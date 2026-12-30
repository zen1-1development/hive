Hive has no account, no ads and no tracking. The people who make Hive don't receive your chats, notes, keys or games. Hive is open source, so anyone can check this in the code.

For the Hive app, version 2.3, and the Hive website. Last changed on 30 December 2026.

## What stays on your PC

Hive saves these things on your own PC, in the `Hive` folder in your user folder:

- your chats, with the pictures agents took in Studio
- your notes, tasks and settings, and where the folders of your games are
- your library: the text of what you added, the original files, and the addresses of web pages
- your thumbnails, with the words you typed, the AI, the price and the date of each one
- the references you saved for thumbnails, with their names and notes. References you don't save are forgotten when Hive closes, except in a picture you got ready for your own AI.
- scripts that agents changed in Studio, as they were before and after, so you can undo a change
- if you use your own plan: which plan it is, how much of it is used and when it starts again
- how much each agent and AI used and about what it cost. This has names and numbers, not what was said.
- pictures you got ready to make in your own AI: the text and copies of the references, in `data\hand-over`
- the games you connected to Stats, with the history of their numbers. With a Roblox key also what only the owner sees, such as earnings and how many players come back. These numbers are not encrypted.
- backups, when you make one or restore one. Your keys, chats and stats are not in them.
- your AI keys, encrypted for your account on this computer: by Windows itself, or on macOS and Linux with a key that your keychain or keyring keeps. If a computer has no keyring, Hive does not save keys. The last four characters stay readable, so you can tell your keys apart.
- when Hive last looked for a new version, and what it found
- a short error log, and older versions of agents and notes you changed or deleted

Your agents are saved in `.claude\agents`, in your user folder or in a game's folder. A game you add from its open place in Studio gets a folder in `Hive\games`. Paused agents are in `agents-paused` next to it.

## What is sent to an AI

An agent needs an AI to think. When you send a message, Hive sends this straight to the AI you picked for that agent:

- your message and the chat so far
- the agent's instructions, and the names and descriptions of its team
- the name of your game, and the name and number of its place in Studio
- the names of the note topics and libraries you gave the agent
- what the agent reads while it works: notes, parts of your library, scripts, objects, the output, pictures of your place and the names of other open places
- your key for that AI, or your sign-in with ChatGPT, so that it knows whose account it is

A teammate gets its task from the agent that leads it. If you picked another AI for that teammate, the task and what the teammate reads go to that AI.

In a group chat, every agent that answers gets what was said in the group. If the agents use different AIs, that text goes to each of those companies.

When you connect or check an AI, Hive sends it your key to ask which models you can use.

Adding something to your library sends it to no AI. An AI only gets the parts an agent looks up while it works.

Claude and ChatGPT can write a summary of a long chat, so less has to be sent. Hive saves it with that chat and sends it back to the same company. ChatGPT, Grok and OpenRouter also get a code made from the chat and the agent, so they can charge less for text they have seen before.

## When you use your own plan

**Claude, through Claude Code.** Hive starts the Claude Code program that you installed and signed in to yourself. Hive never sees or keeps your password or sign-in. It asks Claude Code if you are signed in and with which plan, and throws away the email address and organization in that answer. Hive gives the program the things listed above, and Claude Code sends them to Anthropic under your own account and its settings. Hive tells Claude Code not to save these talks.

**Grok plan.** It works the same way with Grok's own program, which sends them to xAI. Grok's program keeps its talks in the folder `.grok\sessions` in your user folder.

**ChatGPT plan.** You sign in at OpenAI in your browser. OpenAI gets the name Hive and a random number for this PC. Hive keeps the sign-in on your PC, encrypted in the same way as your keys. A shortened form of your email address, a registration number and an account number stay readable, so that you can tell your accounts apart. Hive sends the things listed above straight to OpenAI.

While an agent works on a Claude or Grok plan, its instructions and a one-time pass for that run are in `data\plan-runs`. Hive deletes them afterwards.

## What is sent for a thumbnail

When you press the button that shows the price, or say yes to an agent that asks, Hive sends this to the picture AI you picked:

- your description, title and look, and Hive's instructions for a good thumbnail
- the references you added, what each one is for and your notes about them, and the picture itself when you ask for a change to it
- your key for that AI

Hive draws the pictures you add again first, so hidden details such as where a photo was taken are left out. When an agent made the picture, the agent's own AI sees it too. An agent that may make pictures also tells its AI the names, uses and notes of your saved references, but not the pictures. Some picture AIs answer with a link. Hive then gets the picture from that address without your key, and the server there sees your internet address.

If you make the picture with your own plan, Hive sends nothing. It gets the text and the pictures ready in a folder on your PC, and you take them to ChatGPT, Gemini or Grok yourself. Hive removes them after 14 days, or sooner when you throw them away. A file you saved or changed there yourself stays.

To show models and prices, Hive also asks OpenRouter, or the address of another AI that you added, for its list. Nothing you typed is sent for that. Hive uploads nothing to Roblox.

## Which companies

Nothing goes through a server of ours. Each company also sees your internet address, and has its own rules about how long it keeps things and what it uses them for:

- Claude: [Anthropic](https://www.anthropic.com/legal/privacy)
- ChatGPT: [OpenAI](https://openai.com/policies/privacy-policy/)
- Gemini: [Google](https://policies.google.com/privacy). On the free tier, Google may use what you send to improve its products.
- Grok: [SpaceXSI, formerly xAI](https://docs.x.ai/developers/faq/security)
- OpenRouter: [OpenRouter](https://openrouter.ai/privacy), and the company whose model you pick there
- Another AI that you add yourself: the owner of the address you filled in

With a key, the company's rules for API use count. With your own plan, the rules and privacy settings of your own account count. Those can differ, so check both.

With Ollama and a model that runs on your PC, this stays on your PC.

## When you connect a game to Stats

Hive asks Roblox for the public numbers of the games you connected: players, visits, likes, favourites, badges and the icon. It does so every 15 minutes while Hive runs, and about every minute while you look at the Stats page. Hive sends only the numbers of the games and the name Hive. You are not signed in for it. Roblox sees your internet address.

If you add a Roblox key for a game, Hive sends that key to Roblox and to nobody else, and asks for the numbers that only the owner can see, such as how many players come back and what they spend. That happens when you open the game's page.

Hive keeps the history of the numbers on your PC. The key is encrypted like your AI keys. Taking a game off the Stats page deletes its history and its key.

When you paste a game link to get pictures for a thumbnail, Hive asks Roblox for the public pictures of that game in the same way.

## When Hive looks for a new version

Once a day, and when you press "Check now", Hive asks GitHub which version is the newest. If you press "Update now", Hive downloads the new version from there. GitHub sees your internet address and the name Hive, and nothing about you or your games. You can turn the daily check off on the **Customize** page. Hive never updates before you say so.

## When you add a web page

If you add a web address to your library, or press "Get it again", Hive asks that website for the page. The website sees your internet address, which page you want and the name Hive. Hive sends no cookies.

## Other programs Hive works with

- **Roblox Studio.** Hive talks to Studio on your own PC. Agents that may use Studio can search the Roblox store, read Roblox's guides and list your places without asking you. Studio sends those requests to [Roblox](https://en.help.roblox.com/hc/en-us/articles/115004630823). If you allow an agent to upload a picture, insert an asset, make something with Roblox's AI or save a place, that goes to Roblox too. With "Always allow" on, agents can make shapes, textures and materials with Roblox's AI without asking you first.
- **Claude Code.** Your agents are normal Claude Code agents, so Claude Code can use them. If you press "Open in Claude Code", Claude Code does the work and Anthropic's rules apply. If you let every Claude session use Hive's memory, Claude Code can read your notes and add to them.
- **Edge or Chrome.** Hive's window is drawn by [Microsoft Edge](https://www.microsoft.com/privacy/privacystatement) or Google Chrome, or on macOS and Linux also by Chromium or Brave. Hive gives it its own folder, away from your normal browser. The browser may still contact its maker. On a PC with none of these, Hive opens in your usual browser.

## When you share a team

Hive makes a file in your Downloads folder. It isn't sent anywhere until you send it. Your saved keys, chats, libraries and game folders are left out. Hive also looks for keys, email addresses and names in the text, but it can miss something, so read the text first.

A backup is different: it holds everything you made, also the text of your agents and notes as it is. Don't send it to anyone you don't trust.

## The Hive website

The website has no cookies, no forms and no tracking of its own, and loads nothing from other companies. The website and the download are hosted by GitHub. GitHub sees the internet address of visitors, as every host does. [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement)

## Delete your data

- **One chat:** open its menu and choose **Delete**. It is gone for good. What it cost, and the scripts it changed, stay in their own lists.
- **Script changes:** open **Games**, then **All script changes**, and choose **Forget these changes** in the menu.
- **A key:** remove that AI on the **AIs** page. Delete the key on the company's website too. For a ChatGPT plan, removing it signs Hive out at OpenAI. A number and the shortened email address stay for the next time, until you uninstall Hive. For Claude Code and Grok, sign out in those programs.
- **Agents, notes, thumbnails and your library:** what you delete stays in the folders `data\trash` and `data\history` inside the `Hive` folder, so that you can get it back. Older versions of what you changed are in `data\history` too. Empty those folders to remove it for good. A deleted thumbnail or saved reference goes there completely, with its original, your words and the notes. While a thumbnail exists, its original and details are in `thumbnails\.hive`. If you delete a picture outside Hive, delete its files there too. Backups from before you deleted something still contain it.
- **Backups:** they are in the folder `backups`. Delete the ones you don't want.
- **Everything:** uninstall Hive and tick "Delete all of that too, except backups". On macOS and Linux, run `sh ~/Hive/install.sh --uninstall --delete-memory` in a terminal. Without the tick, or without `--delete-memory`, uninstalling removes your saved keys and sign-ins and the window's folder, and keeps the rest. Remove a ChatGPT plan in Hive first, so that OpenAI signs it out right away. Either way your agents stay where they are until you delete them there, and so do team files you saved.

We have no copy, so we can't look up, send or delete anything for you. For what an AI company has kept, ask that company.

## Children

Hive doesn't ask for your age or collect anything about you. The AI companies have their own age limits. If you are too young for one of them, use it only with a parent, if that company allows it.

## Changes and questions

If Hive starts to handle your data in another way, this page changes first, with a new date at the top.

Hive is made by zen1-1development. Ask questions on [Hive's page on GitHub](https://github.com/zen1-1development/hive/issues). Everyone can read what you write there, so leave out anything private.
