import { useEffect } from "react";
import "./App.css";
import { useStore } from "./store.ts";
import { Workbench } from "./workbench/Workbench.tsx";

export default function App() {
  const initWorker = useStore((state) => state.initWorker);

  useEffect(() => {
    initWorker();
  }, [initWorker]);

  return (
    <div className="app">
      <div className="header">
        <h1>cryptlight</h1>
      </div>
      <Workbench />
    </div>
  );
}
