import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  js.configs.recommended,
  ...tseslint.configs.recommended,
  globalIgnores(["node_modules/**"]),
  // k6 부하 시험 스크립트 — k6 가 주는 전역 값(실행 환경 · 사람 번호 · 파일 읽기)
  {
    files: ["loadtest/**/*.js"],
    languageOptions: { globals: { __ENV: "readonly", __VU: "readonly", __ITER: "readonly", open: "readonly" } },
  },
]);
