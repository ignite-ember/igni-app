/** The plugin marketplaces on a phone: one to add, then those there are,
 *  each with its whole address, as inset groups
 *  (`panels/plugins/MarketplacesPage.tsx` on the desktop). */

import type { MarketplaceCatalog } from "../components/panels/plugins/marketplace";
import { PhoneButtonRow, PhoneFieldRow, PhoneForm, PhoneGroup } from "./PhoneForm";

export interface PhoneMarketplacesProps {
  catalog: MarketplaceCatalog;
  url: string;
  onUrlChange: (url: string) => void;
  adding: boolean;
  refreshing: boolean;
  removing: (name: string) => boolean;
  onAdd: () => void;
  onRemove: (name: string) => void;
  onRefresh: () => void;
}

/** When a catalogue was last read: "24 Nov 2026", or as it was given. */
export function fetchedOn(at: string): string {
  const day = new Date(at);
  if (!at || Number.isNaN(day.getTime())) return at;
  return day.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function PhoneMarketplaces({
  catalog,
  url,
  onUrlChange,
  adding,
  refreshing,
  removing,
  onAdd,
  onRemove,
  onRefresh,
}: PhoneMarketplacesProps) {
  const ready = !!url.trim() && !adding;
  return (
    <PhoneForm label="Marketplaces">
      <PhoneGroup
        header="Add a marketplace"
        footer="A git repository that lists plugins. Once it is added, you can browse and install all of them."
      >
        <PhoneFieldRow
          label="Repository"
          hideLabel
          type="url"
          value={url}
          placeholder="github.com/owner/repo"
          onChange={onUrlChange}
          onSubmit={() => ready && onAdd()}
        />
        <PhoneButtonRow disabled={!ready} onClick={onAdd}>
          {adding ? "Adding…" : "Add marketplace"}
        </PhoneButtonRow>
      </PhoneGroup>

      {catalog.marketCount === 0 ? (
        <div className="ios-empty ios-empty--short">
          <strong>No marketplaces yet</strong>
          Add one above to browse its plugins.
        </div>
      ) : (
        <>
          {catalog.markets.map((m) => {
            const name = m.removableName;
            const going = name !== null && removing(name);
            return (
              <PhoneGroup key={m.displayName}>
                <div className="ios-row phone-form-market">
                  <span className="phone-form-market-name">{m.displayName}</span>
                  <span className="phone-form-market-url">{m.url}</span>
                  <span className="phone-form-market-meta">
                    {m.pluginCount} {m.pluginCount === 1 ? "plugin" : "plugins"}
                    {m.lastFetched && ` · updated ${fetchedOn(m.lastFetched)}`}
                  </span>
                </div>
                {name !== null && (
                  <PhoneButtonRow danger disabled={going} label={`Remove ${m.displayName}`} onClick={() => onRemove(name)}>
                    {going ? "Removing…" : "Remove"}
                  </PhoneButtonRow>
                )}
              </PhoneGroup>
            );
          })}
          <PhoneGroup>
            <PhoneButtonRow disabled={refreshing} onClick={onRefresh}>
              {refreshing ? "Refreshing…" : "Refresh all"}
            </PhoneButtonRow>
          </PhoneGroup>
        </>
      )}
    </PhoneForm>
  );
}
