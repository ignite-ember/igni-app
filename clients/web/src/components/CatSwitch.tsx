import { useCatShown } from "./catSetting";
import { usePhoneLayout } from "../mobile";

/** The account menu's switch for the sidebar's cat. */
export function CatSwitch() {
  const [shown, setShown] = useCatShown();
  const phone = usePhoneLayout();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      aria-label={phone ? "Show the cat in the chat" : "Show the cat in the header"}
      className="cat-switch"
      onClick={() => setShown(!shown)}
    >
      <span className="cat-switch-track">
        <span className="cat-switch-thumb" />
      </span>
    </button>
  );
}
