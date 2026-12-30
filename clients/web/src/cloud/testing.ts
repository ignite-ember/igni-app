/**
 * A snapshot as the desktop shell sends it, for the switch's tests and
 * the `?demo=cloud` sandbox. The wire names are the shell's
 * (`cloud/switchboard.rs` `BackendSnapshot`).
 */

export function shellSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    side: "local",
    state: "local",
    reason: null,
    detail: null,
    credential_warning: false,
    mode: "local_and_cloud",
    cloud: "available",
    cloud_reason: null,
    switch_visible: true,
    chip_visible: true,
    can_use_local: true,
    can_use_cloud: true,
    backend_key: "local",
    local_activity: { runs: 0, approvals: 0 },
    notice: null,
    vm: null,
    group_name: "Engineering",
    retry_in_ms: null,
    sign_in_waiting: false,
    spaces: [],
    space: null,
    space_offer: null,
    ...overrides,
  };
}

/** Two spaces, room for a third, and two profiles to make it on. */
export const TWO_SPACES = {
  spaces: [
    { id: "p1", name: "My space", is_default: true, profile: "Standard", profile_note: null },
    { id: "s2", name: "Release work", is_default: false, profile: "Build box", profile_note: null },
  ],
  space: "p1",
  space_offer: {
    max_spaces: 3,
    profiles: [
      { id: "v1", name: "Standard", memory_mib: 2048, vcpus: 2, docker: false },
      { id: "v2", name: "Build box", memory_mib: 8192, vcpus: 4, docker: true },
    ],
  },
};
