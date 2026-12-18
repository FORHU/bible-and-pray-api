/**
 * The agreement a reader accepts before recording a verse. A recording goes into offline voice
 * downloads only when its reader has accepted the CURRENT version and not withdrawn; recordings
 * from readers who have not keep streaming as before.
 *
 * PLACEHOLDER: the wording below was written by the development team as a stand-in and has NOT
 * been reviewed by a lawyer. It must be replaced with reviewed text before it is relied on. When
 * the wording changes, give it a new `version`: readers are then asked again, and only acceptances
 * of the new version count for offline downloads.
 */
export const RECORDING_AGREEMENT = {
  version: "2026-12-18-draft-1",
  /** True while the wording is the placeholder, so clients and reviewers can tell. */
  draft: true,
  title: "Before you record (draft wording, pending legal review)",
  body: [
    "This wording is a draft placeholder and is under legal review. It is not the final agreement.",
    "You are recording your own voice reading a Bible verse, and you agree to share it with other readers of Bible and Pray.",
    "You allow FORHU to store your recording, play it to readers in the app, make a compressed copy of it, and let signed-in readers save it on their phones to listen offline.",
    "Your display name is shown with your recording. Your email address is never shown.",
    "This covers the recordings you have already made and the ones you make from now on.",
    "[Legal review: how a reader withdraws, what happens to copies already saved on phones, age and guardian consent, and the licence of recordings read from CC BY-SA texts.]",
  ],
} as const;

export type RecordingAgreementView = {
  version: string;
  draft: boolean;
  title: string;
  body: readonly string[];
  /** Whether the signed-in reader has accepted this version and not withdrawn it. */
  accepted: boolean;
  acceptedAt: string | null;
};
