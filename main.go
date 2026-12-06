package main

import (
	"embed"
	"log"

	"github.com/bobbyrc/merdeka/internal/runner"
	"github.com/bobbyrc/merdeka/services"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func init() {
	application.RegisterEvent[string]("runner:log")
	application.RegisterEvent[runner.Progress]("runner:progress")
	application.RegisterEvent[runner.Prompt]("runner:prompt")
	application.RegisterEvent[string]("runner:prompt_cleared")
	application.RegisterEvent[runner.JobStatus]("runner:finished")
	application.RegisterEvent[runner.BatchStatus]("runner:batch")
}

func main() {
	sysSvc := services.NewSystemService()
	cfgSvc := services.NewConfigService(sysSvc)
	runSvc := services.NewRunnerService(sysSvc)
	cacheSvc := services.NewCacheService(sysSvc, runSvc)
	artSvc := services.NewArtworkService(sysSvc)
	discoverySvc := services.NewDiscoveryService(sysSvc)

	app := application.New(application.Options{
		Name:        "Merdeka",
		Description: "Desktop GUI for Gemba/Skyscraper",
		Services: []application.Service{
			application.NewService(sysSvc),
			application.NewService(cfgSvc),
			application.NewService(runSvc),
			application.NewService(cacheSvc),
			application.NewService(artSvc),
			application.NewService(discoverySvc),
		},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(assets),
			Middleware: services.NewMediaMiddleware(sysSvc),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	sysSvc.SetApp(app)
	runSvc.SetApp(app)

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Merdeka — Skyscraper GUI",
		Width:            1360,
		Height:           860,
		MinWidth:         1024,
		MinHeight:        680,
		BackgroundColour: application.NewRGB(14, 16, 21),
		URL:              "/",
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarDefault,
		},
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
