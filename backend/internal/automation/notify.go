package automation

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"mongoui/internal/config"
	"net"
	"net/http"
	"net/smtp"
	"net/url"
	"os"
	"strings"
	"time"
)

func (m *Manager) sendWebhook(ctx context.Context, rule config.AlertRule, payload map[string]any) error {
	return m.postWebhook(ctx, rule.WebhookURL, rule.WebhookSecret, payload)
}

func (m *Manager) postWebhook(ctx context.Context, rawURL, secret string, payload map[string]any) error {
	if err := validateWebhookURL(rawURL); err != nil {
		return err
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	for attempt := 0; attempt < 3; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, rawURL, bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json")
		if secret != "" {
			mac := hmac.New(sha256.New, []byte(secret))
			mac.Write(body)
			req.Header.Set("X-Mongoui-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
		}
		resp, err := m.client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return nil
			}
			err = fmt.Errorf("webhook returned HTTP %d", resp.StatusCode)
		}
		if attempt == 2 {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(1<<attempt) * time.Second):
		}
	}
	return nil
}

func (m *Manager) sendEmail(ctx context.Context, rule config.AlertRule, value float64) error {
	subject := fmt.Sprintf("[MongoUI] %s triggered", rule.Name)
	body := fmt.Sprintf(
		"Alert %s triggered.\n\nConnection: %s\nDatabase: %s\nCollection: %s\nValue: %.6g\nThreshold: %s %.6g\n",
		rule.Name, rule.ConnectionID, rule.Database, rule.Collection, value, rule.Operator, rule.Threshold,
	)
	return m.sendMail(ctx, rule.EmailTo, subject, body)
}

func (m *Manager) sendMail(ctx context.Context, to, subject, body string) error {
	cfg, err := m.config.GetSMTP()
	if err != nil {
		return err
	}
	if !cfg.Enabled || cfg.Host == "" || cfg.From == "" {
		return errors.New("SMTP is not configured")
	}
	port := cfg.Port
	if port == 0 {
		port = 587
	}
	message := []byte("From: " + cfg.From + "\r\n" +
		"To: " + to + "\r\n" +
		"Subject: " + subject + "\r\n" +
		"MIME-Version: 1.0\r\n" +
		"Content-Type: text/plain; charset=utf-8\r\n\r\n" + body)
	addr := fmt.Sprintf("%s:%d", cfg.Host, port)
	var auth smtp.Auth
	if cfg.Username != "" {
		auth = smtp.PlainAuth("", cfg.Username, cfg.Password, cfg.Host)
	}
	done := make(chan error, 1)
	recipients := []string{}
	for _, recipient := range strings.Split(to, ",") {
		if trimmed := strings.TrimSpace(recipient); trimmed != "" {
			recipients = append(recipients, trimmed)
		}
	}
	if len(recipients) == 0 {
		return errors.New("no email recipients")
	}
	go func() { done <- smtp.SendMail(addr, auth, cfg.From, recipients, message) }()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case err := <-done:
		return err
	}
}

func validateWebhookURL(raw string) error {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return err
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return errors.New("webhook URL must use http or https")
	}
	if os.Getenv("MONGOUI_ALLOW_PRIVATE_WEBHOOKS") == "1" {
		return nil
	}
	host := parsed.Hostname()
	if host == "" {
		return errors.New("webhook URL has no host")
	}
	addresses, err := net.LookupIP(host)
	if err != nil {
		return err
	}
	for _, address := range addresses {
		if address.IsLoopback() || address.IsPrivate() || address.IsLinkLocalUnicast() || address.IsUnspecified() {
			return errors.New("webhook URL resolves to a private address")
		}
	}
	return nil
}
