import { runJob } from './swap.ts'
// app.asar has to be one plain file here, not a folder
;(process as { noAsar?: boolean }).noAsar = true
runJob(process.argv[2]).catch(() => process.exit(1))
