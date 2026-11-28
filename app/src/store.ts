import { create, type StateCreator } from "zustand";
import { devtools } from "zustand/middleware";
import type { WorkerInput, WorkerOutput } from "./worker";
import {
  createWorkbenchSlice,
  type WorkbenchState,
} from "./workbench/slice.ts";
import CryptlightWorker from "./worker?worker";

const worker = new CryptlightWorker();
const send = (input: WorkerInput) => {
  worker.postMessage(input);
};

type WorkerState = {
  workerInited: boolean;
  /** Whether indicators are loaded. */
  workerReady: boolean;
  wordsetReady: boolean;

  initWorker: () => void;
};

export type State = WorkerState & WorkbenchState;

const workbenchSlice = createWorkbenchSlice(send);

const stateCreator: StateCreator<State> = (set, get, store) => ({
  ...workbenchSlice(set, get, store),

  workerInited: false,
  workerReady: false,
  wordsetReady: false,

  initWorker: () => {
    if (get().workerInited) {
      return;
    }
    set({ workerInited: true });

    worker.addEventListener("message", ({ data }: { data: WorkerOutput }) => {
      if (data.type === "ready") {
        if (data.what === "indicators") {
          set({ workerReady: true });
          get().requestIndicators();
        } else {
          set({ wordsetReady: true });
          get().rerunAll();
        }
      } else if (data.type === "error") {
        console.error("Worker error:", data.error);
      } else {
        get().handleWorkbenchOutput(data);
      }
    });

    send({ type: "download" });
  },
});

export const useStore = import.meta.env.PROD
  ? create<State>()(stateCreator)
  : create<State>()(devtools(stateCreator));
