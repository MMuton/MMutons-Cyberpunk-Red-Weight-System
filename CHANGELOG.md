## 2.5
- Updated to Foundry V13. This version no longer runs on V12.
- Moving a container to another sheet now takes its contents along.
- A container with items in it no longer merges with a container of the same name on the receiving actor.
- The capacity bar takes a single line and stays visible at the top of the Gear tab while the item list scrolls.
- Fixed container icons and the container window's text being unreadable in light mode.
- Hint texts are readable in dark mode.
- The right-click container options no longer show on characters you can't edit.
- New setting "Pop-up Notifications" (Full, Minimal or None). It replaces "Show Container Move Notifications": worlds that had that turned on start on Full, all others on Minimal. Minimal only shows a pop-up when something you tried didn't happen.
- Example items now use icons that ship with the system, since the Black Chrome icons moved to the DLC module.
- New setting "Can't Move at Double Capacity" (off by default): a character carrying twice their carry capacity or more can't move their token. The GM can still move them.
- New setting "Maximum Carry Capacity" (0 = no limit): caps every character's carry capacity, whatever their BODY or cyberware bonuses.
- New setting "Add Critical Injury upon Over-encumbrance" with a field for the injury's name. When a character goes over capacity, that Critical Injury is copied from the Items sidebar onto them and is removed again once they're back under capacity.
## 2.4
- Upgrade “Additional adjustment” now accepts percentages (like -20% of the item’s weight), including in default-weights.json.
- Capacity bars and weight labels now use the system’s notched corners instead of rounded ones.
- Added setting “Two-State Equipping” (world, off by default). When enabled: 

The equip icon toggles between Equipped and Carried, and Owned is renamed to Carried.

Equipped items put into a bag become Carried.

Equipping an item takes it out of its bag.
- Added 274 more items to the default-weights.json (Generic weapons, cyberdecks etc)
- Updated weights: BMG-500 (4) and Engage Rocket Launcher (2.5).
## 2.3
- Added containers section on the Gear tab, just above Gear, with each bag's contents listed under it. (Can be turned off per client)
- You can now drag items onto a bag to store them. You can also drag them anywhere else on the Gear tab to take them out. They light up dynamically to show you where you can and can't drop.
- Moved the capacity bar shown next to the bag's weight to the data section to prevent truncating the bar.
- Added the right-click option "Move to Another Container".
- Setting "Show Container Move Notifications" (world, off by default).
- Upgrade weight counts on any item it's installed in, not just weapons.
- Lax clone now matches uses the longest match.
- Bunch of bug fixes.