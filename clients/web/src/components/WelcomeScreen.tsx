import { onCloud } from "../cloud/backendState";
import type { StatusUpdate } from "../protocol/messages";
import { usePhoneLayout } from "../mobile";
import { BrandMark } from "./BrandMark";
import { useCatShown } from "./catSetting";
import { WelcomeCatSpot } from "./ChatCat";
import { FirstRunSetup } from "./FirstRunSetup";
import { CardGrid } from "./page/CardGrid";
import { EntityCard } from "./page/EntityCard";

/** What the empty chat offers, as the command each card runs. */
const WELCOME_CAPS: readonly { command: string; desc: string }[] = [
  {
    command: "/agents",
    desc: "Dispatch to a specialist — architect, debugger, …",
  },
  { command: "/skills", desc: "Workflows like /commit and /pr" },
  { command: "/workflows", desc: "Run a CC-style multi-phase workflow" },
  { command: "/schedule", desc: "Background tasks that report back" },
  { command: "/loop", desc: "Repeat a prompt across a batch until done" },
  { command: "/mcp", desc: "Plug in external tools and data sources" },
  { command: "/plugins", desc: "Install skills, agents and hooks" },
  { command: "/extensions", desc: "Installed extensions and their settings" },
];

/**
 * The empty chat — the most-looked-at screen there is, so it is branded
 * the same way as the header. On a fresh install, where nothing below
 * works without a model, it leads with the setup.
 */
export function WelcomeScreen({
  groupName,
  groupMark,
  status,
  onLogin,
  onCommand,
}: {
  groupName: string;
  groupMark: string | null;
  status: StatusUpdate | null;
  onLogin: () => void;
  onCommand: (command: string) => void;
}) {
  // The cat sits here, big, in place of igni's mark, and goes to the
  // composer's edge with the first message (ChatCat). On the desktop a
  // group's own mark stays, and the cat is on the composer from the start.
  const phone = usePhoneLayout();
  const [catShown] = useCatShown();
  return (
    <div className="conversation">
      <div className="col">
        <div className="welcome">
          {catShown && (phone || !groupMark) ? (
            <WelcomeCatSpot />
          ) : (
            <div className="welcome-mark">
              <BrandMark mark={groupMark} size={56} />
            </div>
          )}
          <h1>{groupName}</h1>
          <p>Your AI agent, in this project.</p>
          {status && !status.model_configured ? (
            <FirstRunSetup onLogin={onLogin} signedInAs={status.cloud_email ?? ""} cloud={onCloud()} />
          ) : null}
          <CardGrid className="welcome-caps">
            {/* The app's own card, so the tiles are the ones every other
                page draws. `onOpen` makes the whole card a button:
                click, Enter or Space, so a keyboard reaches it. As
                clickable divs the welcome screen had nothing focusable
                once a signed-in person was no longer offered "Sign in"
                (R639), and axe failed its scrollable region
                (scrollable-region-focusable, R683's spec). No
                `label`: the card's own words are its name, and an
                `aria-label` that left them out failed axe's
                label-content-name-mismatch. The command is the title: a
                name, a chip and a two-letter tile said it three times. */}
            {WELCOME_CAPS.map(({ command, desc }) => (
              <EntityCard
                key={command}
                className="welcome-cap"
                name={<code>{command}</code>}
                icon={false}
                compact
                // Two lines at most; the full words on hover when a
                // narrow column clamps them.
                description={<span title={desc}>{desc}</span>}
                onOpen={() => onCommand(command)}
              />
            ))}
          </CardGrid>
          <p className="welcome-hint">
            Enter to send · Shift+Enter newline · / commands · @ files · $ shell
          </p>
        </div>
      </div>
    </div>
  );
}
