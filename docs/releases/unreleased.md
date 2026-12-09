# Unreleased

What is merged on main since the last release. At the release it moves into `docs/releases/v<version>.md`.

## Unchecked mode in the mode picker

The composer's mode picker offers **Unchecked**, igni-core's new mode in which
every tool call runs with **no check at all**: no approval, no safety guard, no
protected files, no blocked commands and no rules. While it is on, the mode chip
under the composer is filled in the danger colour with a dot, so it cannot be
missed; its tooltip says what is off.

It works only where the organisation allows it (an org admin's switch on the
group's page in igni server's portal), or on a desktop with no organisation.
Where it is not allowed, picking it leaves the mode as it was and says why in the
conversation — and so does any other refused mode switch, which used to fail
silently. It needs an igni-core with unchecked mode; with an older one the pick
is refused as an unknown command.
