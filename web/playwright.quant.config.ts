import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/quant-browser',timeout:60000,use:{baseURL:'http://localhost:3012',headless:true,channel:process.env.PLAYWRIGHT_CHANNEL},workers:1});
