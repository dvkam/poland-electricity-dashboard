import { useLayoutEffect, useRef } from "react";
import { commands } from "./commands";
import type { DashboardApi, DashboardState, Dispatch } from "./commands";

export function useDashboardApi(dispatch: Dispatch, state: DashboardState) {
  const current = useRef({ dispatch, state });
  const listeners = useRef(new Set<(state: DashboardState) => void>());
  useLayoutEffect(() => {
    const changed = state !== current.current.state;
    current.current = { dispatch, state };
    if (changed) {
      for (const listener of listeners.current) {
        try {
          listener(structuredClone(state));
        } catch (error) {
          console.error("Dashboard subscriber failed", error);
        }
      }
    }
  }, [dispatch, state]);
  useLayoutEffect(() => {
    const subscriptions = listeners.current;
    const api: DashboardApi = Object.freeze({
      commands,
      dispatch: (command) => current.current.dispatch(command),
      getState: () => structuredClone(current.current.state),
      subscribe(listener) {
        subscriptions.add(listener);
        return () => {
          subscriptions.delete(listener);
        };
      },
    });
    window.dashboard = api;
    return () => {
      Reflect.deleteProperty(window, "dashboard");
      subscriptions.clear();
    };
  }, []);
}
