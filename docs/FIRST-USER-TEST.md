# First-user test

Find out whether a new person can use Reelwire without help. It takes about 15 minutes per person. Three people are enough to show the big problems.

## Before they sit down

1. Run `npm start` and open the address in a private Chrome window, so they get the real first screen.
2. Put a short video of someone talking on the desktop, 30 to 90 seconds long.
3. Choose someone who has not seen the editor. Phone video apps are enough experience.

## What to say

> "This is a video editor. I am testing the editor, not you. Please think out loud. I will not help unless you are completely stuck."

Then give them the tasks. Do not explain any button.

| # | Task | Done alone / with help / failed | Minutes | Where they hesitated |
|---|---|---|---|---|
| 1 | Before clicking: say what you think this is and what you would do first | | | |
| 2 | Get your video in and play it | | | |
| 3 | Cut off the first 3 seconds | | | |
| 4 | Cut it in two and put a transition between the parts | | | |
| 5 | Add the title "My talk" and move it to the top of the picture | | | |
| 6 | Undo that, then bring it back | | | |
| 7 | Ask the assistant to add captions | | | |
| 8 | Correct one word in a caption | | | |
| 9 | Save the finished video as a file | | | |

Task 7 needs Claude Code or Codex installed and signed in on the computer.

## Did it pass?

Onboarding passes when, for each of three people:

- tasks 2 and 9 are done with no help, and
- at least seven of the nine are done with no help, and
- the video is playing within 2 minutes of the first screen.

Fix any place where two people get stuck, then test with someone new.

## Results so far

| Date | Who | Result |
|---|---|---|
| 2026-12-22 | AI tester 1, screen only | All tasks done. The title took about 20 tries |
| 2026-12-22 | AI tester 2, screen only, after fixes | All nine tasks done. The title took 6 actions |

No real person has been tested yet.
