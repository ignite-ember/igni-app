/** A page header's right-hand controls, as bare round icons: a search
 *  that expands from its icon, Filter and Sort menus, refresh, and a
 *  gear — each only when asked for, always in that order — then the
 *  page's one primary "+ Add" button. Pass it as the frame's
 *  `headerExtras`, or as {@link PageTabs}' `controls`. */

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { usePhoneLayout } from "../../mobile";

import { FilterIcon, GearIcon, NamedIcon, RefreshIcon, SortIcon } from "../Icons";
import { ControlMenu } from "../panels/ControlMenu";
import { PanelSearch } from "../panels/PanelSearch";
import { Button } from "./Button";

export interface HeaderSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** The icon's and the input's accessible name: "Search plugins". */
  label: string;
}

export interface HeaderMenu<K extends string = string> {
  options: readonly { key: K; label: string; icon?: ReactNode }[];
  current: K;
  onPick: (key: K) => void;
  /** Lit while it narrows anything. Defaults to "not the first option". */
  active?: boolean;
  /** Defaults to "Filter" / "Sort". */
  label?: string;
  icon?: ReactNode;
}

export interface HeaderButton {
  onClick: () => void;
  label: string;
  /** The tooltip, when it says more than the label. */
  title?: string;
  /** Spins and disables the button while true. */
  busy?: boolean;
}

/** Lit: it narrows or reorders something. */
function isActive<K extends string>(spec: HeaderMenu<K>): boolean {
  return spec.active ?? spec.current !== spec.options[0]?.key;
}

export function PageHeaderControls<F extends string, S extends string>({
  search,
  filter,
  sort,
  refresh,
  settings,
  add,
  children,
}: {
  search?: HeaderSearch;
  filter?: HeaderMenu<F>;
  sort?: HeaderMenu<S>;
  refresh?: HeaderButton;
  /** The gear, last. */
  settings?: HeaderButton;
  /** The primary "+ {text}" button, last: only where the page can add. */
  add?: HeaderButton & { text: string };
  /** More icon buttons ({@link Button} `variant="icon"`), after refresh
   *  and before the gear. */
  children?: ReactNode;
}) {
  // Only one menu open at a time.
  const [openMenu, setOpenMenu] = useState<"sort" | "filter" | null>(null);
  // igni mobile puts the icon buttons in the header's trailing slot
  // (AppHeader); the search stays with the page.
  const phone = usePhoneLayout();
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setActionSlot(phone ? document.getElementById("app-header-actions") : null);
  }, [phone]);

  // A phone's bar has room for three: with more, Sort is a second part of
  // the Filter menu.
  const joined = phone && !!filter && !!sort && [refresh, settings, add, children].filter(Boolean).length > 1;

  const menu = <K extends string>(
    which: "filter" | "sort",
    spec: HeaderMenu<K>,
    label: string,
    icon: ReactNode,
  ) => (
    <ControlMenu
      label={spec.label ?? label}
      icon={spec.icon ?? icon}
      active={isActive(spec) || (joined && !!sort && isActive(sort))}
      open={openMenu === which}
      onToggle={() => setOpenMenu(openMenu === which ? null : which)}
      onClose={() => setOpenMenu(null)}
      options={spec.options}
      current={spec.current}
      onPick={(key) => spec.onPick(key)}
      also={
        joined && sort
          ? { label: sort.label ?? "Sort", options: sort.options, current: sort.current, onPick: (key) => sort.onPick(key as S) }
          : undefined
      }
    />
  );

  // iOS adds from the bar's trailing end, with a plus.
  const addsInBar = phone && !!actionSlot;

  const icons = (
    <>
      {filter && menu("filter", filter, "Filter", <FilterIcon />)}
      {sort && !joined && menu("sort", sort, "Sort", <SortIcon />)}
      {refresh && (
        <Button
          variant="icon"
          busy={refresh.busy}
          onClick={refresh.onClick}
          label={refresh.label}
          title={refresh.title ?? refresh.label}
        >
          <RefreshIcon />
        </Button>
      )}
      {children}
      {settings && (
        <Button
          variant="icon"
          onClick={settings.onClick}
          label={settings.label}
          title={settings.title ?? settings.label}
        >
          <GearIcon />
        </Button>
      )}
      {addsInBar && add && (
        <Button variant="icon" busy={add.busy} onClick={add.onClick} label={add.label} title={add.title ?? add.label}>
          <NamedIcon name="plus" size={22} />
        </Button>
      )}
    </>
  );

  return (
    <div className="page-controls">
      {search && (
        <PanelSearch
          value={search.value}
          onChange={search.onChange}
          placeholder={search.placeholder}
          label={search.label}
        />
      )}
      {actionSlot ? createPortal(icons, actionSlot) : icons}
      {add && !addsInBar && (
        <Button
          variant="primary"
          size="sm"
          className="page-controls-add"
          icon={<NamedIcon name="plus" size={14} />}
          busy={add.busy}
          onClick={add.onClick}
          aria-label={add.label}
          title={add.title ?? add.label}
        >
          {add.text}
        </Button>
      )}
    </div>
  );
}
