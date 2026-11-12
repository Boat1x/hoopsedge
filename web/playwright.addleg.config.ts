import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/browser',testMatch:'add-leg.spec.ts',timeout:60000,workers:1,use:{baseURL:'http://127.0.0.1:3048',headless:true,channel:'chrome'},reporter:'list'});
