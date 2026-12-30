/** An expanding search control for a panel header, the same one the
 *  Plugins catalog uses: an icon that opens an inline input and collapses
 *  back when empty and blurred. Shared so MCPs and Extensions read like
 *  Plugins. */

import { useEffect, useRef, useState } from "react";

import { SearchIcon, XIcon } from "../Icons";
import { Button } from "../page/Button";
import { isMobileApp, usePhoneLayout, IosSearchField } from "../../mobile";

export function PanelSearch({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  label: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const open = expanded || value.length > 0;
  // igni mobile on a phone: iOS's search bar, always there under the title.
  const phone = usePhoneLayout();

  useEffect(() => {
    if (expanded) inputRef.current?.focus();
  }, [expanded]);

  if (phone) {
    return (
      <div className="page-search-ios">
        <IosSearchField value={value} onChange={onChange} placeholder="Search" label={label} />
      </div>
    );
  }
  if (!open) {
    return (
      <Button variant="icon" label={label} onClick={() => setExpanded(true)}>
        <SearchIcon />
      </Button>
    );
  }
  return (
    <div className="page-search">
      <SearchIcon size={13} />
      <input
        ref={inputRef}
        className="page-search-input"
        enterKeyHint={isMobileApp() ? "search" : undefined}
        placeholder={placeholder}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onChange("");
            setExpanded(false);
          }
        }}
      />
      <button
        className="page-search-clear"
        aria-label="Close search"
        onClick={() => {
          onChange("");
          setExpanded(false);
        }}
      >
        <XIcon size={10} />
      </button>
    </div>
  );
}
