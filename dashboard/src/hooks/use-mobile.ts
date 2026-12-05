import { useSyncExternalStore } from "react"

// Match the dashboard shell's Tailwind xl breakpoint and its compact page styles.
const compactDashboardQuery = "(width < 80rem)"

function subscribe(onChange: () => void) {
  const query = window.matchMedia(compactDashboardQuery)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function getSnapshot() {
  return window.matchMedia(compactDashboardQuery).matches
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
