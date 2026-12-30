// Command roosty runs the Roosty Mail server.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/roostymail/roosty/server/internal/server"
	"github.com/roostymail/roosty/server/internal/settings"
	"github.com/roostymail/roosty/server/internal/store"
	"github.com/roostymail/roosty/server/internal/web"
)

var version = "dev"

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// envInt reads a whole number between min and max from the environment. Unset
// gives zero, which the server reads as "use the default"; anything else that
// is not a number in range stops the start, so a typo is not silently ignored.
func envInt(key string, min, max int) (int, error) {
	v := os.Getenv(key)
	if v == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < min || n > max {
		return 0, fmt.Errorf("%s must be a whole number between %d and %d, got %q", key, min, max, v)
	}
	return n, nil
}

func main() {
	listen := env("ROOSTY_LISTEN", ":8080")
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		resp, err := http.Get("http://127.0.0.1" + listen + "/healthz")
		if err != nil || resp.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		return
	}
	level := slog.LevelInfo
	if os.Getenv("ROOSTY_DEBUG") == "true" {
		level = slog.LevelDebug
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: level})))
	if err := run(listen); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run(listen string) error {
	dataDir := env("ROOSTY_DATA_DIR", "./data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fmt.Errorf("data dir: %w", err)
	}
	st, err := store.Open(dataDir)
	if err != nil {
		return err
	}
	defer st.Close()
	cfg, err := settings.NewManager(st)
	if err != nil {
		return err
	}
	opts := server.Options{DataDir: dataDir, Web: web.FS(), Version: version, SetupToken: os.Getenv("ROOSTY_SETUP_TOKEN")}
	if opts.LoginMaxPerIP, err = envInt("ROOSTY_LOGIN_MAX_PER_IP", 1, 100000); err != nil {
		return err
	}
	if opts.LoginMaxPerAccount, err = envInt("ROOSTY_LOGIN_MAX_PER_ACCOUNT", 1, 100000); err != nil {
		return err
	}
	if v := os.Getenv("ROOSTY_TRUSTED_PROXIES"); v == "0" {
		opts.ProxyHops = -1 // never read X-Forwarded-For
	} else if opts.ProxyHops, err = envInt("ROOSTY_TRUSTED_PROXIES", 1, 10); err != nil {
		return err
	}
	srv, err := server.New(st, cfg, opts)
	if err != nil {
		return err
	}
	hs := &http.Server{Addr: listen, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = hs.Shutdown(sctx)
		srv.Close()
	}()
	if settings.DevMode() {
		slog.Warn("development mode is on (ROOSTY_DEV=true): unencrypted mail servers are allowed. Do not use in production")
	}
	slog.Info("Roosty Mail listening", "addr", listen, "version", version, "mailConfigured", cfg.Configured())
	if err := hs.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
