// Command seed inserts deterministic demo data into a local MongoDB instance.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	uri := flag.String("uri", envOr("MONGOUI_SEED_MONGO_URI", "mongodb://127.0.0.1:27017"), "MongoDB connection URI")
	dbName := flag.String("db", envOr("MONGOUI_SEED_DB", "mongoui_demo"), "target database name")
	reset := flag.Bool("reset", true, "drop the target database before seeding")
	flag.Parse()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	client, err := mongo.Connect(ctx, options.Client().ApplyURI(*uri))
	if err != nil {
		log.Fatalf("connect: %v", err)
	}
	defer func() { _ = client.Disconnect(context.Background()) }()
	if err := client.Ping(ctx, nil); err != nil {
		log.Fatalf("ping %s: %v", *uri, err)
	}

	db := client.Database(*dbName)
	if *reset {
		if err := db.Drop(ctx); err != nil {
			log.Fatalf("drop %s: %v", *dbName, err)
		}
	}

	now := time.Now().UTC()
	users := []any{
		bson.D{
			{Key: "name", Value: "Alice"},
			{Key: "email", Value: "alice@example.com"},
			{Key: "active", Value: true},
			{Key: "profile", Value: bson.D{
				{Key: "city", Value: "Shanghai"},
				{Key: "address", Value: bson.D{{Key: "zip", Value: "200000"}}},
			}},
			{Key: "tags", Value: bson.A{"vip", "beta"}},
			{Key: "createdAt", Value: now.Add(-48 * time.Hour)},
		},
		bson.D{
			{Key: "name", Value: "Bob"},
			{Key: "email", Value: "bob@example.com"},
			{Key: "active", Value: false},
			{Key: "profile", Value: bson.D{
				{Key: "city", Value: "Beijing"},
				{Key: "address", Value: bson.D{{Key: "zip", Value: "100000"}}},
			}},
			{Key: "tags", Value: bson.A{"trial"}},
			{Key: "createdAt", Value: now.Add(-24 * time.Hour)},
		},
		bson.D{
			{Key: "name", Value: "Carol"},
			{Key: "email", Value: "carol@example.com"},
			{Key: "active", Value: true},
			{Key: "profile", Value: bson.D{
				{Key: "city", Value: "Shenzhen"},
				{Key: "address", Value: bson.D{{Key: "zip", Value: "518000"}}},
			}},
			{Key: "tags", Value: bson.A{"vip"}},
			{Key: "createdAt", Value: now.Add(-2 * time.Hour)},
		},
	}
	orders := []any{
		bson.D{
			{Key: "orderNo", Value: 1001},
			{Key: "region", Value: "EMEA"},
			{Key: "status", Value: "paid"},
			{Key: "amount", Value: 129.5},
			{Key: "items", Value: bson.A{
				bson.D{{Key: "sku", Value: "A-1"}, {Key: "qty", Value: 2}},
				bson.D{{Key: "sku", Value: "B-2"}, {Key: "qty", Value: 1}},
			}},
			{Key: "createdAt", Value: now.Add(-36 * time.Hour)},
		},
		bson.D{
			{Key: "orderNo", Value: 1002},
			{Key: "region", Value: "APAC"},
			{Key: "status", Value: "pending"},
			{Key: "amount", Value: 59},
			{Key: "items", Value: bson.A{
				bson.D{{Key: "sku", Value: "C-3"}, {Key: "qty", Value: 1}},
			}},
			{Key: "createdAt", Value: now.Add(-12 * time.Hour)},
		},
		bson.D{
			{Key: "orderNo", Value: 1003},
			{Key: "region", Value: "NA"},
			{Key: "status", Value: "paid"},
			{Key: "amount", Value: 240},
			{Key: "items", Value: bson.A{
				bson.D{{Key: "sku", Value: "A-1"}, {Key: "qty", Value: 4}},
			}},
			{Key: "createdAt", Value: now.Add(-3 * time.Hour)},
		},
	}
	events := []any{
		bson.D{
			{Key: "type", Value: "click"},
			{Key: "url", Value: "https://example.com/pricing"},
			{Key: "payload", Value: bson.D{{Key: "source", Value: "newsletter"}}},
			{Key: "createdAt", Value: now.Add(-time.Hour)},
		},
		bson.D{
			{Key: "type", Value: "signup"},
			{Key: "url", Value: "https://example.com/signup"},
			{Key: "payload", Value: bson.D{{Key: "plan", Value: "pro"}}},
			{Key: "createdAt", Value: now.Add(-30 * time.Minute)},
		},
	}

	seeds := []struct {
		collection string
		documents  []any
	}{
		{collection: "users", documents: users},
		{collection: "orders", documents: orders},
		{collection: "events", documents: events},
	}
	for _, seed := range seeds {
		if _, err := db.Collection(seed.collection).InsertMany(ctx, seed.documents); err != nil {
			log.Fatalf("seed %s: %v", seed.collection, err)
		}
		fmt.Printf("seeded %-8s %d documents\n", seed.collection, len(seed.documents))
	}
	fmt.Printf("Demo data ready at %s (database %q)\n", *uri, *dbName)
}
