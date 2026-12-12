import { defineConfig, mergeConfig } from 'vite'
import app from '../../apps/web/vite.config'

// Test a stable dev-server process. File changes must not navigate a running test.
export default mergeConfig(app, defineConfig({ server: { hmr: false, watch: null } }))
