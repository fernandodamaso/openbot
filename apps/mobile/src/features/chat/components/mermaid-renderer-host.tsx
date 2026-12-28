import { useMemo, useState } from "react";
import { HIDDEN_DOM } from "@/shared/lib/expo-go-dom";
import { type MermaidJob, receiveMermaidResult, useMermaidJobs } from "../model/mermaid-diagrams";
import MermaidRenderer from "./mermaid-renderer.dom";

function MermaidRendererInstance({ jobs, strict }: { jobs: readonly MermaidJob[]; strict: boolean }) {
  const [started, setStarted] = useState(false);
  if (!started && jobs.length > 0) setStarted(true);
  if (!started) return null;
  return (
    <MermaidRenderer
      jobs={jobs}
      strict={strict}
      onResult={async (result) => receiveMermaidResult(result)}
      dom={HIDDEN_DOM}
    />
  );
}

export function MermaidRendererHost() {
  const jobs = useMermaidJobs();
  const strictJobs = useMemo(() => jobs.filter((job) => !job.open), [jobs]);
  const openJobs = useMemo(() => jobs.filter((job) => job.open), [jobs]);
  return (
    <>
      <MermaidRendererInstance jobs={strictJobs} strict />
      <MermaidRendererInstance jobs={openJobs} strict={false} />
    </>
  );
}
