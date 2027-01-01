/** A plugin installed from its repository, over the installed ones: a field
 *  and its button as rows of one group, as the marketplaces' is. */

import { PhoneButtonRow, PhoneFieldRow, PhoneForm, PhoneGroup } from "./PhoneForm";

export function PhoneInstallPlugin({
  value,
  onChange,
  installing,
  onInstall,
}: {
  value: string;
  onChange: (next: string) => void;
  installing: boolean;
  onInstall: () => void;
}) {
  const ready = !!value.trim() && !installing;
  return (
    <PhoneForm label="Install a plugin">
      <PhoneGroup header="Install from a repository">
        <PhoneFieldRow
          label="Repository"
          hideLabel
          type="url"
          value={value}
          placeholder="github.com/owner/repo"
          onChange={onChange}
          onSubmit={() => ready && onInstall()}
        />
        <PhoneButtonRow disabled={!ready} onClick={onInstall}>
          {installing ? "Installing…" : "Install"}
        </PhoneButtonRow>
      </PhoneGroup>
    </PhoneForm>
  );
}
