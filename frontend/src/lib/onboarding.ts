import * as React from "react"

export type OnboardingStep = "connection" | "collection" | "query" | "chart"

export interface OnboardingState {
  steps: Record<OnboardingStep, boolean>
  dismissed: boolean
}

const KEY = "mongoui-onboarding:v1"
const EVENT = "mongoui-onboarding-change"
const STEPS: OnboardingStep[] = ["connection", "collection", "query", "chart"]

function read(): OnboardingState {
  const fallback: OnboardingState = {
    steps: { connection: false, collection: false, query: false, chart: false },
    dismissed: false,
  }
  try {
    if (typeof localStorage === "undefined") return fallback
    const raw = localStorage.getItem(KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<OnboardingState>
    return {
      steps: {
        connection: Boolean(parsed.steps?.connection),
        collection: Boolean(parsed.steps?.collection),
        query: Boolean(parsed.steps?.query),
        chart: Boolean(parsed.steps?.chart),
      },
      dismissed: Boolean(parsed.dismissed),
    }
  } catch {
    return fallback
  }
}

function write(state: OnboardingState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* storage may be unavailable */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function markOnboardingStep(step: OnboardingStep) {
  const state = read()
  if (state.steps[step]) return
  state.steps[step] = true
  write(state)
}

export function dismissOnboarding() {
  const state = read()
  state.dismissed = true
  write(state)
}

export function useOnboarding() {
  const [state, setState] = React.useState<OnboardingState>(() => read())
  React.useEffect(() => {
    const refresh = () => setState(read())
    window.addEventListener(EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])
  const completed = STEPS.filter((step) => state.steps[step]).length
  return { ...state, completed, total: STEPS.length, allDone: completed === STEPS.length }
}

export const ONBOARDING_STEPS = STEPS
