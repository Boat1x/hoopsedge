// Performance claims require inputs available at the actual decision time.
export const TRACK_RECORD = {
  as_of: "2026-11-02",
  status: "unvalidated_live_calibration",
  limitation: "Retrospective reports used final participant information. They do not establish an early-pregame edge. No reliable live ROI, Brier score, log loss, CLV or calibration interval is currently available.",
  next_step: "Archive decision inputs and fitted models, then evaluate prospectively with chronological holdouts and game/day block bootstrap.",
};
