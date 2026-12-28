import type { HyperSpeedApi } from '../shared/types'

declare global {
  interface Window {
    api: HyperSpeedApi
  }
}

export {}
