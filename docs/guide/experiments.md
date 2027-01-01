## Experiments
<!-- slug: experiments -->

<!-- picture: /img/bear-dizzy.webp alt: Experiments are off until you turn them on -->

Some new features start as experiments: off unless you turn them on, while
they're tried out. Turn one on or off in Settings > Advanced > Experiments
(the ⓘ beside each says what it does), with nothing to restart. The switches are kept under `experiments` in `runner.json` in
Threadbear's data folder, read at every turn, so an agent can set them
there too:

```json
"experiments": { "council": true }
```

Once an experiment has proved itself it becomes a standard part of
Threadbear, and its switch goes.

To keep memory files on one Mac, turn on **Local-only Memory Vault**. It
pauses all memory sharing with your other computers, and Settings > Runners
won't switch one on while it's on. Start a fresh thread in one project to
learn from that project. Global and folder memory indexes are omitted.
Approved rules still apply. Old conversations keep their context. Models
still see the messages and relevant notes, and normal thread and project
syncing continues. Existing cloud copies stay in place. Before you switch
local-only off, switch off Get this Mac's memory for every other computer:
once it's off, memory goes to any computer still switched on.

<!-- experiments:start -->
The ones there are now, and what each does, are in
[docs/experiments.md](../experiments.md), which is made from the experiments
themselves so it stays true.
<!-- experiments:end -->
