# Put IRONFALL on the internet (free, no command line)

Do this once, on a computer.

1. Unzip `ironfall-battleground.zip`.
2. Sign up at https://github.com, then create a new repository (for example `ironfall`).
3. On the empty repository page choose "uploading an existing file". Drag in everything
   INSIDE the unzipped folder (the folders `client`, `server`, `shared`, `test` and the files),
   not the outer folder itself. `render.yaml` must end up at the top level. Press "Commit changes".
4. Sign up at https://render.com with your GitHub account.
5. New -> Blueprint -> pick your repository -> Apply / Deploy.
6. When it says "Live", open the `https://....onrender.com` address and press PLAY ONLINE.
   Send that address to your friends.

## Playing together
A room starts 45 seconds after its first player joins. Everyone who presses PLAY ONLINE in that
time is in the same match; bots fill the rest. Latecomers get a new room.

## Free plan limits (checked December 2026; see render.com/docs/free)
- The server sleeps after 15 minutes with no traffic. The next visit takes about a minute.
- 5 GB of bandwidth a month. Without a card on file the service is suspended when it runs out.
- 0.1 CPU: fine for one match; for many at once use a paid instance and raise MAX_ROOMS.
