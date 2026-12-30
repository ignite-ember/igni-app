/**
 * A file the chat opened — a finished task's edited file, a file pill —
 * read on a page of its own over the chat, as igni's other pages come
 * in: from the right, with the chat under it, and back by a swipe right
 * from anywhere, Android's back button, or the Chat tab. The file is
 * Files' own page for one (`FileScreen`), so text wraps, a picture or a
 * PDF is drawn, and in the iOS app what the web view cannot draw opens in
 * Quick Look.
 *
 * On a phone's screen only: split, the chat has the Files pane beside it,
 * and a file opens there (App's file viewer).
 */

import { useRef } from "react";

import type { IgniClient } from "../protocol/client";
import { useFilesPrefs } from "../components/pages/files/useFilesPrefs";
import { baseName } from "./filesList";
import { IosStack, type StackPage } from "./Ios";
import { FileScreen } from "./PhoneFiles";

export function PhoneArtifact({
  client,
  path,
  onOpenFile,
  onClose,
}: {
  client: IgniClient;
  /** The window's preview: the file showing. */
  path: string;
  /** A link in the file to another one, which takes its place, as in Files. */
  onOpenFile: (path: string) => void;
  /** Once the page has gone back off the screen. */
  onClose: () => void;
}) {
  const prefs = useFilesPrefs();
  const scrollMemory = useRef(new Map<string, number>()).current;

  const pages: StackPage[] = [
    // The chat is under the page itself: this one only holds its place,
    // so a swipe back shows it at once.
    { key: "chat", render: () => null },
    {
      key: `file:${path}`,
      render: (back) => (
        <FileScreen
          client={client}
          path={path}
          prefs={prefs}
          scrollMemory={scrollMemory}
          onOpenFile={onOpenFile}
          back="Chat"
          onBack={back}
        />
      ),
    },
  ];

  return (
    // A region named for its file, as VoiceOver's rotor lists it.
    <section className="phone-artifact" aria-label={baseName(path)}>
      <IosStack pages={pages} onPop={onClose} anywhere />
    </section>
  );
}
