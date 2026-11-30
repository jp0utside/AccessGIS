# Testing with a screen reader or switches

A short script for one test session. It takes about 45 minutes for all modes. Everything you record stays in your browser until you save it as a file yourself.

## Before you start

1. Open the lab at https://jp0utside.github.io/AccessGIS/ in the browser you want to test. Chrome, Edge, Firefox and Safari all work. (To run it on your own computer instead, see the README; the addresses below then start at `http://localhost:5173/`.)
2. **The first page asks for a basemap key.** Choose "Continue without basemap" unless you were given a key or have your own ArcGIS key. Without one the map shows the county layers on a plain background, and everything in this script works the same. With one, type or paste it into "ArcGIS basemap key" and choose "Use this key". The key stays in your browser tab until you close it. It is not in the recording you send back. You are asked once per visit.
3. Start your screen reader (VoiceOver: Command + F5. NVDA: Control + Alt + N). If you test with switches, map them to Space (switch 1) and Enter (switch 2), or to Space alone for one switch.
4. Write down the browser, the screen reader and its version, and its speech rate. The recording keeps the browser name but cannot see the screen reader.
5. The map on a stage is an application region, so single letter keys go to the map and not to the screen reader. Tab always moves out of the map. Escape closes the menu if it is open, and leaves the stage if it is not.
6. Now and then you may hear "Loading." The lab loads its data as it is needed, and says so when a key has to wait more than a moment. The key you pressed, and any you pressed after it, act when the data is there.

## For each mode

Open the stage from the addresses below, added to the end of the site's address (for example `https://jp0utside.github.io/AccessGIS/modes/list/stage/?scenario=starter&record=on&task=short-hop`). Each one turns recording on and picks the first task; the recording carries on when you change mode with the mode selector at the top, and when you leave a stage with Escape and open another.

| Mode | Keyboard | Two switches | One switch |
| --- | --- | --- | --- |
| Reading order | `modes/reading-order/stage/?scenario=starter&record=on&task=short-hop` | add `&input=switch2` | add `&input=switch1` |
| Arrow picker | `modes/arrow-picker/stage/?scenario=starter&record=on&task=short-hop` | add `&input=switch2` | add `&input=switch1` |
| Focus region | `modes/focus-region/stage/?scenario=starter&record=on&task=short-hop` | add `&input=switch2` | add `&input=switch1` |
| List | `modes/list/stage/?scenario=starter&record=on&task=short-hop` | add `&input=switch2` | add `&input=switch1` |

Then, on the stage:

1. **Listen to the first announcement.** Press H for help (keyboard), or open the command menu and choose Help (switches: see "How to open the menu" on the menu card).
2. **Explore for two minutes with no task.** Move around, describe a place (D, or Describe in the menu), ask where you are (W).
3. **Run the tasks.** In the "Test session" card (Tab to it; it is after the command menu), pick a task from the Task list, read the question, and press "Start the task". Focus goes back to the map and the mode starts at the task's start place. The task ends by itself when you reach the target: you hear "Task done" and what it took. To stop early, press "Give up" in the card, or choose "Give up the task" in the command menu.
4. **Add a note** in the card whenever something is worth remembering. Notes are stamped with the time.

### The tasks

| Task | Question |
| --- | --- |
| A short hop | Find Belmont Library, starting from the Redwood City main library downtown. |
| A long hop across the county | Find Menlo Park Library, starting from Westlake Branch Library in Daly City. |
| A target at the edge of the map | Find East Palo Alto Library, the library farthest east, starting from CSM Library in San Mateo. |
| A polygon target | Find the city of Half Moon Bay, starting from the city of San Mateo. |
| A target inside a crowded area | Find the Community Learning Center in South San Francisco, starting from Millbrae Library. |
| A target with no name | Find Caltrain station 9, in Burlingame, starting from Caltrain station 16, in Redwood City. |

Three more tasks are in the wells scenario (5,673 wells): use `scenario=wells&task=large-layer` in place of `scenario=starter&task=short-hop`. All three have the same start and the same target. Try them last, in this order.

| Task | Question |
| --- | --- |
| A target in a large layer | Find Well 453, in Woodside, starting from Well 1251, in Half Moon Bay. Give up when it stops being useful: how long that took is the result. |
| A target in a large layer, with a filter | The same, but narrow the layer first: open the command menu, choose Filter, then "In a city or community", and Woodside. |
| A target in a large layer, with find by name | The same, with a keyboard: press Slash (/) on the map, type 453, and press Enter. |

Run at least the short hop, the long hop and the polygon target in every mode. `docs/benchmark.md` has the best case for each task, mode and input, to compare with afterwards. Do not look at it first.

## What to note

Speech:

- Was any announcement too long? Which one, and what could go?
- Was anything said twice, or not said at all? (VoiceOver and NVDA differ on repeated text.)
- Did you always know where you were after a move: the place, and where it is?
- When a task ended, did you hear both the place and "Task done", or did one cut the other off?
- Did the screen reader read the letters you pressed (H, W, M) as its own commands?

One switch (auto-scan):

- Did the scan talk over itself: did the next item start before the last one had finished? Try 1.5 seconds, then a slower speed (Settings, "Time on each item").
- Could you press in time for the item you wanted? How often did you take the wrong one?
- Could you pause the scan and start it again?
- Could you get to the command menu, and out of the stage, without help?

Two switches:

- How many presses did a wrong turn cost? There is no "previous" with two switches.

Press timing (Settings, "Press timing"), if it applies to you:

- Does a long hold of one second open the menu reliably?
- With "Several presses" on, is the wait before each press acts acceptable? The setting says how long it is.

The list mode:

- With the list and the map both shown, press V for "list only" and "map only". Did you keep your place?
- Leave the map with Tab and read the list with the screen reader's own heading and list commands. Is it the same list, in the same order, with the same words?
- Is "1.2 miles south of the previous" enough to picture where an item is? Would you rather hear the direction from a fixed place?

Filter (every mode, every input):

- Open the command menu and choose Filter. Could you set a filter without typing? With one switch, was the list of cities, which is cut into groups, quicker or slower than you expected?
- After a filter was set, did you know how many places were left, and where you were?
- With a filter on, steps between places that are not next to each other in the layer say no distance or direction. Did you miss it?
- The stage always shows the filter and a "Clear the filter" button. Could you find out which filter was on without looking (O for the overview, or the Filter row of the menu)?

Find by name (keyboard and screen reader):

- Press Slash on the map. Did the screen reader say you were in a field, and read the results as you typed?
- Did it say the result that Enter would choose? Did focus come back to the map afterwards, on the place you chose?
- Escape in the field closes the results, then goes back to the map. Did that feel right, or did you expect it to leave the stage?

Zones (reading order and arrow picker):

- From a library press U for its city and U again for its district, then I to go back in. Was it clear which level you were on, and how many places were beside you?

Everything:

- Where did you get lost, and how did you find your way back?
- What did you expect a key or a switch to do that it did not?

## When you finish

1. In the "Test session" card press "Stop recording".
2. Read the summary in the card. It lists the stages you opened, each task and what it took, the longest announcement, and an estimate of how many announcements were replaced before they could have been heard (at 180 words a minute, so treat it as a hint, not a measurement).
3. Press "Save the session (JSON)" and "Save the summary (text)". Your browser saves two files, named `map-lab-session-` and the date, usually in your Downloads folder.
4. **Send both files by email** to the person who asked you to test, with your own notes: the browser, the screen reader and its speech rate, and anything you want to say. Nothing is uploaded by the site. The files only leave your computer when you attach them yourself.
5. Press "Discard the recording" if others use the same browser. Closing the tab also removes it, and the basemap key with it.

## What the recording holds

Every command that ran with its result, the key or switch that caused it and the time; every announcement; presses that the press timing settings dropped; settings changes; which task was running and how it ended; your notes; and the browser's user agent text. It holds no names, no screen content and no basemap key. What you type into "Find by name" is not kept, only the place you chose and how many keys it took. The recording is kept in the tab's session storage so that it survives a change of mode, and it never leaves the browser unless you save and share the file.

You can open the JSON file in any text editor before you send it, to see exactly what it says.
