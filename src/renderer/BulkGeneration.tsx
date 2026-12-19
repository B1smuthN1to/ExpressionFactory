import { useState } from "react";
import { bulkUpscaleTargets, estimateGenerationAnlas } from "../shared/anlas.js";
import { buildRecipe, emptyCharacterSlots, type BulkAction, type BulkProgress, type Character, type Project } from "../shared/project.js";
import { Modal, OutfitPicker, messageFor } from "./dialogs.js";

export function BulkDialog({ project, character, action, close, start }: {
  project: Project; character: Character; action: BulkAction; close: () => void;
  start: (outfitIds: string[], quotedAnlas: number) => Promise<void>;
}) {
  const [outfitIds, setOutfitIds] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const generate = action === "generate";
  const upscales = generate ? [] : bulkUpscaleTargets(project, character, outfitIds);
  const targets = generate ? emptyCharacterSlots(project, character, outfitIds) : upscales.map(({ selection }) => selection);
  const paidTotal = generate
    ? targets.reduce((total, selection) => total + estimateGenerationAnlas(buildRecipe(project, selection), null).total, 0)
    : upscales.reduce((total, { anlas }) => total + anlas, 0);
  const rateCounts = new Map<number, number>();
  for (const { anlas } of upscales) rateCounts.set(anlas, (rateCounts.get(anlas) ?? 0) + 1);
  const charge = [...rateCounts].sort(([a], [b]) => a - b).map(([rate, count]) => rate + " × " + count.toLocaleString()).join(" + ");
  const outfits = new Set(targets.map(({ outfitId }) => outfitId)).size;
  const unit = generate ? "empty slot" : "image";
  return <Modal title={generate ? "Generate bulk" : "Bulk upscale"} close={() => { if (!starting) close(); }}>
    <form className="form-stack" onSubmit={async (event) => {
      event.preventDefault();
      if (starting || !targets.length) return;
      setStarting(true);
      setError("");
      try { await start(outfitIds, paidTotal); close(); }
      catch (error) { setError(messageFor(error)); setStarting(false); }
    }}>
      <OutfitPicker id="bulk-outfits" outfits={character.outfits} outfitIds={outfitIds}
        change={setOutfitIds} allLabel="All outfits" disabled={starting} />
      <div className="bulk-estimate" aria-live="polite">
        <div>
          <strong>{character.name}</strong>
          {targets.length ? <p className="muted">{targets.length} {unit}{targets.length === 1 ? "" : "s"} across {outfits}
            {" "}{outfits === 1 ? "outfit" : "outfits"}</p> : <p className="muted">{generate
              ? "No empty slots in these outfits." : "No images eligible for 2× upscaling in these outfits."}</p>}
        </div>
        {generate && <div>
          <strong>{paidTotal.toLocaleString()} Anlas</strong>
          <p className="muted">Est. before Opus allowance</p>
        </div>}
      </div>
      {!generate && charge && <p className="bulk-charge" aria-live="polite">
        This will spend <strong>{paidTotal.toLocaleString()} Anlas</strong> ({charge}).
      </p>}
      <p className="muted">{generate
        ? "Each empty slot gets one candidate in grid order. Review and approve the sprites you want to export."
        : "Each slot uses its approved sprite or newest original candidate. Originals with a saved upscale are skipped. Each 2× result needs your approval for export; you can approve them together when the run finishes."}</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="dialog-actions">
        <button type="button" onClick={close} disabled={starting}>Cancel</button>
        <button className="primary" disabled={starting || !targets.length}>
          {starting ? "Starting…" : generate ? "Start bulk generation" : "Start bulk upscale"}
        </button>
      </div>
    </form>
  </Modal>;
}

export function ApproveUpscalesDialog({ characterName, count, savedCount, close, approve }: {
  characterName: string; count: number; savedCount?: number; close: () => void; approve: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const candidates = count === 1 ? "candidate" : "candidates";
  const remaining = savedCount !== undefined && count < savedCount;
  return <Modal title="Approve upscaled candidates?" close={() => { if (!busy) close(); }}>
    <form className="form-stack" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      setError("");
      try { await approve(); close(); }
      catch (error) { setError(messageFor(error)); setBusy(false); }
    }}>
      <p className="muted">{remaining
        ? <>{count} of {savedCount} 2× {candidates} from bulk upscale for <strong>{characterName}</strong>
          {" "}{count === 1 ? "is" : "are"} still waiting for approval.</>
        : <>Bulk upscale saved {count} new 2× {candidates} for <strong>{characterName}</strong>.</>}
        {" "}Approve {count === 1 ? "it" : "them all"} for export? Each upscale becomes the export sprite for its
        {" "}expression, replacing any earlier approval.</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="dialog-actions">
        <button type="button" onClick={close} disabled={busy} autoFocus>Not now</button>
        <button className="primary" disabled={busy}>{busy ? "Approving…" : "Approve " + count + " " + candidates}</button>
      </div>
    </form>
  </Modal>;
}

export function BulkStatus({ progress, stop, dismiss, upscaleApproval }: {
  progress: BulkProgress; stop: () => void; dismiss: () => void;
  upscaleApproval?: { count: number; review: () => void };
}) {
  const { action, characterName, projectName, completed, total, current, phase, error } = progress;
  const running = phase === "running" || phase === "stopping";
  const task = action === "upscale" ? "Bulk upscale" : "Bulk generation";
  const result = action === "upscale" ? "Upscales saved" : "Candidates saved";
  const heading = task + (phase === "complete" ? " complete"
    : phase === "failed" ? " stopped on error" : phase === "stopped" ? " stopped" : "");
  return <section className="bulk-status" aria-label={task}>
    <div className="bulk-status-title">
      <strong>{heading}</strong>
      <small className="muted" title={projectName + " / " + characterName}>{projectName} / {characterName}</small>
    </div>
    <div className="bulk-status-meter">
      <div className="bulk-status-caption" role="status">
        <span>{completed} / {total} {result.toLowerCase()}</span>
        {current && <small className="muted" title={current}>{current}</small>}
      </div>
      <progress aria-label={result} value={completed} max={total} />
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    {running ? <button type="button" onClick={stop} disabled={phase === "stopping"}>
      {phase === "stopping" ? "Stopping after current…" : "Stop after current"}
    </button> : <div className="button-row bulk-status-actions">
      {upscaleApproval && <button type="button" className="secondary-highlight" onClick={upscaleApproval.review}>
        Approve {upscaleApproval.count} {upscaleApproval.count === 1 ? "upscale" : "upscales"}…
      </button>}
      <button type="button" className="quiet" onClick={dismiss} aria-label="Dismiss bulk progress">Dismiss</button>
    </div>}
  </section>;
}
