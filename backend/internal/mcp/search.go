package mcp

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func searchMatchExpr(mode, pattern string) bson.M {
	input := any("$$kv.k")
	if mode != "field" {
		input = bson.M{"$convert": bson.M{
			"input":   "$$kv.v",
			"to":      "string",
			"onError": "",
			"onNull":  "",
		}}
	}
	return bson.M{
		"$expr": bson.M{
			"$gt": bson.A{
				bson.M{
					"$size": bson.M{
						"$filter": bson.M{
							"input": bson.M{"$objectToArray": "$$ROOT"},
							"as":    "kv",
							"cond": bson.M{
								"$regexMatch": bson.M{
									"input":   input,
									"regex":   pattern,
									"options": "i",
								},
							},
						},
					},
				},
				0,
			},
		},
	}
}

var (
	errMissingSearchTerm = errors.New("search term is required")
	errShortSearchTerm   = errors.New("search term must be at least 2 characters")
)

type searchCollectionResult struct {
	Collection string `json:"collection"`
	Count      int64  `json:"count"`
	Sample     any    `json:"sample"`
}

type facetCount struct {
	Count int64 `bson:"count"`
}

func facetSearch(ctx context.Context, coll *mongo.Collection, match any, limit int64) (searchCollectionResult, int64, error) {
	pipeline := mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$facet", Value: bson.D{
			{Key: "count", Value: mongo.Pipeline{{{Key: "$count", Value: "count"}}}},
			{Key: "sample", Value: mongo.Pipeline{{{Key: "$limit", Value: limit}}}},
		}}},
	}
	cursor, err := coll.Aggregate(ctx, pipeline)
	if err != nil {
		return searchCollectionResult{}, 0, err
	}
	defer cursor.Close(ctx)
	var rows []struct {
		Count  []facetCount `bson:"count"`
		Sample []bson.D     `bson:"sample"`
	}
	if err := cursor.All(ctx, &rows); err != nil {
		return searchCollectionResult{}, 0, err
	}
	if len(rows) == 0 || len(rows[0].Count) == 0 || rows[0].Count[0].Count == 0 {
		return searchCollectionResult{}, 0, nil
	}
	count := rows[0].Count[0].Count
	return searchCollectionResult{Count: count, Sample: rows[0].Sample}, count, nil
}

func toolSearch(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	database, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	term := strings.TrimSpace(argStrDefault(args, "term", ""))
	if term == "" {
		return "", errMissingSearchTerm
	}
	if len(term) < 2 {
		return "", errShortSearchTerm
	}
	mode := argStrDefault(args, "mode", "value")
	if mode != "field" {
		mode = "value"
	}
	field := argStrDefault(args, "field", "")
	limit := clampLimit(argInt(args, "limit", 0), 3, 20)
	maxCollections := clampLimit(argInt(args, "maxCollections", 0), 100, 500)
	pattern := regexp.QuoteMeta(term)
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	db := client.Database(database)
	allNames, err := db.ListCollectionNames(ctx, bson.M{})
	if err != nil {
		return "", err
	}
	names := make([]string, 0, len(allNames))
	for _, name := range allNames {
		if !strings.HasPrefix(name, "system.") {
			names = append(names, name)
		}
	}
	totalCollections := len(names)
	truncated := false
	if int64(len(names)) > maxCollections {
		names = names[:maxCollections]
		truncated = true
	}
	byIndex := make([]searchCollectionResult, len(names))
	matchesByIndex := make([]int64, len(names))
	var failed atomic.Int64
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	scanned := 0
dispatch:
	for i, name := range names {
		if ctx.Err() != nil {
			break
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			break dispatch
		}
		scanned++
		wg.Add(1)
		go func(index int, collection string) {
			defer wg.Done()
			defer func() { <-sem }()
			match := any(searchMatchExpr(mode, pattern))
			if mode == "value" && field != "" {
				match = bson.M{field: bson.M{"$regex": pattern, "$options": "i"}}
			}
			result, matches, err := facetSearch(ctx, db.Collection(collection), match, limit)
			if err != nil {
				failed.Add(1)
				return
			}
			if matches > 0 {
				result.Collection = collection
				byIndex[index] = result
				matchesByIndex[index] = matches
			}
		}(i, name)
	}
	wg.Wait()
	results := make([]searchCollectionResult, 0)
	for i := range byIndex {
		if matchesByIndex[i] > 0 {
			results = append(results, byIndex[i])
		}
	}
	if scanned < len(names) {
		truncated = true
	}
	return jsonText(map[string]any{
		"term":             term,
		"mode":             mode,
		"results":          results,
		"scanned":          scanned,
		"totalCollections": totalCollections,
		"truncated":        truncated,
		"timedOut":         ctx.Err() != nil,
		"failed":           failed.Load(),
	})
}
