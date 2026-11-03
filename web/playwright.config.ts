import { defineConfig } from '@playwright/test';
import analysis from './playwright.analysis.config';
export default defineConfig({ ...analysis, testMatch: 'comparison.spec.ts', fullyParallel: true,
  workers: process.env.CI ? 1 : 3, timeout: process.env.CI ? 120_000 : 90_000, maxFailures: process.env.CI ? 1 : 0 });
