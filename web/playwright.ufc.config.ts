import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/browser',testMatch:'ufc.spec.ts',timeout:60000,workers:1,retries:0,
 use:{baseURL:'http://127.0.0.1:3045',headless:true,channel:process.env.PLAYWRIGHT_CHANNEL,trace:'retain-on-failure'},
 webServer:{command:'npm run demo -- --hostname 127.0.0.1 --port 3045',url:'http://127.0.0.1:3045/ufc',reuseExistingServer:!process.env.CI,timeout:120000},
});
