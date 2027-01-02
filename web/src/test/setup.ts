// Runs before every test file.
import { cleanup } from '@solidjs/testing-library'
import { afterEach, vi } from 'vitest'
import { dismissDialog } from '../components/Dialog'

// jsdom has no ResizeObserver; the message frame uses one to fit its height.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)

afterEach(() => {
  cleanup()
  dismissDialog()
  vi.useRealTimers()
})
