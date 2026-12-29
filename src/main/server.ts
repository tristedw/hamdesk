import path from 'node:path'
import os from 'node:os'
import { serve } from '../server/http.ts'
import pkg from '../../package.json'

// Runs without a window. Handy for testing and for using your own browser.
const dir = process.env.HAMDESK_DIR ?? path.join(os.homedir(), '.hamdesk')
serve({ dir, ui: path.join(__dirname, 'ui'), data: path.join(__dirname, 'data'), version: pkg.version, port: +(process.env.PORT ?? 0), token: process.env.HAMDESK_TOKEN }).then(r => {
  console.log(r.url)
  const bye = () => { r.close().then(() => process.exit(0)) }
  process.on('SIGINT', bye)
  process.on('SIGTERM', bye)
})
