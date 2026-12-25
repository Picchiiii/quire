import type { Out } from '../store'
/** A workspace that does its own work when the main button is pressed. An empty list means it shows the outcome itself. */
export type Job = { run: (step: (n: number) => void) => Promise<Out[]> }
export type JobRef = { current: Job | null }
