# Record code changes

## Attach a patch to a ticket

An implementation record saves the patch and any Git reference provided at the time of posting. Open the **Implementation records** tab next to **All history** to see all records. If a record is attached to a comment, use the diff icon beside its title to open or close the diff within that comment. The button is highlighted when the diff is open. Choose a file to read its changes. The ID is abbreviated; its adjacent copy icon copies the complete ID. If automatic copying is unavailable, a dialog selects the full ID for manual copying. Use the download icon in the record header to get the original patch. Binary changes are listed, and the preview labels files or lines it cannot display.

To post a change, open **Add Comment** and use the paperclip icon, or use the plus icon in the **Implementation records** tab. Use the upload icon to choose a UTF-8 patch file, or paste a unified diff. You can add a repository label and commit ID under **Git reference (optional)**. The × by the patch fields collapses them and keeps the attachment. The paperclip remains highlighted when a draft patch is attached. Use the trash icon in the patch panel to remove the draft attachment. Add an optional comment in the same form and select the send icon to post the implementation record. Its comment can explain the change or record what you checked. Folding the patch field preserves your draft.

Comment edits and deletion leave the patch available. To correct the patch, post a new record and delete the old one using the trash icon at the bottom of the expanded diff, separated from the header actions. Deleting a record leaves its comment. If you explicitly send the comment to a linked remote issue, that operation sends the comment text without the patch or its local link.

## Post From Git

The posting script runs on the computer with your Git repository, using Git, curl and the shell. On Windows, run these steps in Git Bash. The server can keep running in Docker with its usual settings.

Find `scripts/git-kanbalone` in the source archive for your version on the [Kanbalone releases page](https://github.com/wamukat/kanbalone/releases). From the extracted source directory, copy it into a stable location and register the Git alias:

```sh
mkdir -p "$HOME/.local/share/kanbalone"
cp scripts/git-kanbalone "$HOME/.local/share/kanbalone/git-kanbalone"
git config --global alias.kanbalone '!sh "$HOME/.local/share/kanbalone/git-kanbalone"'
```

In the repository whose changes you want to record, set a repository label and, if your server uses a different origin, set its address. `KANBALONE_URL` overrides the Git setting. The default is `http://127.0.0.1:3000`.

```sh
git config --local kanbalone.repository my-project
git config --local kanbalone.url http://127.0.0.1:3000

git kanbalone 123 HEAD
git kanbalone 123 HEAD --comment "Verified after restarting"
git kanbalone 123 abc1234 --comment-file "work report.md"
```

Replace `123` with the ticket's numeric ID and choose one command. The script prints the ticket URL after saving. It sends one commit's file changes and Git reference at a time, including the first commit if it changes files. Empty commits, merge commits, and commits whose parent is unavailable are rejected with an explanation. The patch limit is 1 MiB and the comment limit is 64 KiB.

If the result is uncertain, check the ticket and retry using the same commit, repository label and comment content. Use the same full commit ID if `HEAD` may have moved. The script generates the same retry key from unchanged input. To post an intentional second copy, provide a different `--request-id`. After an error, read the CLI's message and confirm the URL, ticket ID and commit before changing inputs.

To update, copy the script from the updated server's release source archive to the same path. To remove it, run `git config --global --unset alias.kanbalone` and delete the copied file. You can also remove the optional per-repository Git settings with `git config --local --unset kanbalone.url` and `git config --local --unset kanbalone.repository`.

[Back to the user guide](./user-guide.md)
