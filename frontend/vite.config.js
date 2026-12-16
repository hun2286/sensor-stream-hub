import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "전주 기후·센서 관제 (DB-Graph)",
        short_name: "전주센서관제",
        description: "전주 기온·습도·강수량·풍속·기압 차트, 데이터 표 및 현장 이미지·비디오 관제 앱",
        theme_color: "#0f172a",
        background_color: "#0b1120",
        display: "standalone",
        lang: "ko",
        icons: [
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
      "/uploads": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
});
