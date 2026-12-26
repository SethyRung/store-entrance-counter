# Store Monitor

Use Store Monitor to count walk-ins through a single store entrance, track which tables need cleaning, monitor live cameras, and review or export daily totals. Several cameras can cover the same doorway from different angles.

## Sign in

Open the app and sign in with your administrator email and password. Administrator access is required for live monitoring, settings, and daily reports. Public sign-up is disabled.

## Set up cameras

Open **Settings → Cameras**. You can save up to 16 cameras.

### Add cameras from one recorder

1. Open **Recorder Setup**. Enter the device IP, RTSP port, username, and password. The default port is **554**.
2. Choose **Main (01)** for higher video quality or **Sub (02)** for lower bandwidth. Use the stream that shows people crossing the doorway clearly.
3. Enable **Generate cameras** and enter the first and last channel numbers. Both endpoints are included, so **1** through **4** adds four cameras. This setup is for devices that use paths such as `/Streaming/Channels/101` for channel 1's main stream and `/Streaming/Channels/102` for its sub stream.
4. Click **Generate Cameras**, review the names, then click **Save Settings**.

To save the shared connection on its own, turn off **Generate cameras** and click **Apply Connection**, then **Save Settings**. Open **Recorder Setup** again to generate more cameras or choose **Replace saved connection** to update the defaults.

### Add or update one camera

- **Add Camera** lets you enter a name and paste a full RTSP stream URL from your camera or recorder.
- **Use Recorder** on a camera applies the shared connection. Confirm its channel number, click **Use Recorder**, then **Save Settings**. Use this on each camera that should switch to the new defaults after a recorder change.
- Leave a saved camera's **Stream URL** blank to keep its current connection.

## Set up the doorway

In **Settings → Cameras**, choose a camera from the list. Repeat this for each camera that will contribute to the count.

1. Cameras with a marked doorway count entrance traffic, so mark only cameras that show the same physical doorway. Use **Clear** to stop a camera from counting.
2. Click **Set Up Doorway** or **Edit Doorway**. Use **Refresh Snapshot** for a saved camera or **Upload Frame** with a clear JPEG, PNG, or WebP frame from that camera.
3. In the **Areas** list, choose **Doorway** and mark the threshold people cross with a **Rectangle**, **Ellipse**, or **Polygon**. Then choose **IN** and either draw an **Arrow** from outside the doorway toward the store interior, or mark the area just inside the store with one of the other shapes.
   - Drag to draw a rectangle, ellipse, or arrow. Hold **Shift** for a square or circle. For a polygon, click each corner, then click the first point to close it.
   - Click a shape, or its name in the list, to select it. Drag inside it to move it, or drag its handles to reshape it. Drag the round arrow, or press **[** and **]**, to rotate it; hold **Shift** while dragging to turn in 15° steps. Drag a small midpoint handle to add a polygon point.
   - Click the trash icon next to its name or press **Delete** to remove it and draw it again. With a polygon point selected, **Delete** removes only that point.
   - Press the arrow keys to nudge the selected shape or handle. Hold **Shift** for larger steps.
4. Click **Apply Doorway**. Set **Camera position** to match the view. In **Doorway description**, which is sent to Gemini, describe where the doorway appears and which screen direction means entering. For example, “The glass doorway is at the upper right. People enter by moving diagonally down and left onto the café floor.”
5. Click **Save Settings**. Mark the doorway again if the camera moves or its view changes.

## Count walk-ins and walk-outs

1. Save a **Gemini API key** in **Settings → Gemini**. In **Settings → Store**, set the **Timezone** and enter the **Capacity** to see how full the store is. Daily totals roll over at midnight in the store timezone.
2. Open **Live Monitor**. Select a camera under **Configured Cameras** and check **Camera Preview**.
3. Click the play icon (**Start monitoring**) at the top right of any page. The app sends synchronized clips, calibration images, and doorway descriptions to Gemini and counts crossings in both directions. Clips are zoomed in on the doorway, and Gemini is told to ignore staff, whom it recognizes by uniforms, aprons, or work at the door. Allow one clip window plus processing time for the first result.
4. **Live Monitor** shows today's walk-ins, walk-outs, and estimated customers inside. The estimate starts from zero each store-local day, uses windows with counts in both directions, and never goes below zero. Start counting while the store is empty for the closest estimate.
5. Click the square icon (**Stop monitoring**) to end monitoring. Clips and table checks already waiting for Gemini still finish and count. The clip being recorded when you stop is not counted.

## Check walk-ins against orders

Optional: let a camera that sees the counter count orders, so the app can notice customers the entrance missed.

1. In **Settings → Cameras**, click **Set Up Counter** on a camera that sees where customers order. Outline the floor where they stand, not the staff side, then click **Apply Counter** and **Save Settings**.
2. To use another camera later, set up the counter there and click **Clear** on the old one. If several cameras have a counter, they must show the same counter: their clips are sent together, so each order counts once.
3. Orders are counted while monitoring runs, with the same clip settings as the entrance. Each clip is one more paid Gemini request.

The app compares the last 30 minutes. If at least 2 more people ordered than walked in, it adds the difference to **Estimated inside**; the walk-in total doesn't change. If 10 or more people walked in but nobody ordered, **Live Monitor** shows a warning. Orders can't show who left, and a guest who orders again counts again.

## Track tables and the queue

**Table Diary** shows which tables are occupied, need cleaning, or are clean, and how many people are waiting.

1. In **Settings → Cameras**, click **Set Up Tables** on a camera that sees the tables.
2. Outline each table together with its seats. In the list beside the picture, use **+ Table** for more tables and **+ Queue** for the area where customers wait. Select a table to rename it. The store can have one queue. Mark each table on one camera only. If the picture cuts a table off, let its outline reach into the margin around the picture.
3. Click **Apply Zones**, then **Save Settings**. Redraw the zones if the camera moves.
4. In **Settings → Monitoring**, set **Check tables every**. Each check sends one paid Gemini request per camera with tables.
5. Click the play icon (**Start monitoring**) at the top right of any page. It also starts entrance counting.

How to read the results:

- A table changes state after two matching checks. The time is counted from the first of them.
- An alert appears when a table needs cleaning while people are queuing.
- **Average Time to Clean** and **Longest Wait** include only tables seen both getting dirty and becoming clean. Tables reseated before a clean check, and periods interrupted for more than 5 minutes, are left out.
- **Unknown** means no clear reading for 5 minutes. A **+** after a time means the state began before monitoring first saw it.
- Statistics reset at midnight in the store timezone.

Compare the results with what staff see before relying on them. Blocked views and small or distant tables are harder to read.

## Review or correct daily totals

- Open **Daily Entries** and choose a date range with the presets or **From** and **To**.
- Review **Counting Windows** to see which cameras contributed and how each window scored. Use the status filter to search the full date range.
- Select **Review queue** to find skipped, dropped, failed, and over-limit windows. Choose **Review**, fill in the missing walk-in or walk-out counts you can confirm, enter a reason, then save. Select **Already included in the daily total** if a previous edit accounted for those walk-ins.
- Click **Log Entries** to enter a confirmed total, or edit an existing day. Check the **Store local date** and click **Save Total**. This replaces the total for that day. Future automated counts for the same date are added to it.
- Click **Export CSV** to download the daily totals in the selected date range.

## Troubleshooting

| What you see                          | What to check                                                                                                                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Start monitoring** is unavailable   | Save a Gemini API key and set up a doorway, tables, or a counter on at least one camera.                                                                                                             |
| A camera has no preview               | Check the device IP, port, credentials, channel, and stream. The app server needs network access to the recorder. Try **Retry stream** after saving a correction.                                    |
| Calibration tools are unavailable     | Load a fresh snapshot or upload a clean frame from that camera. A saved annotated reference is read-only.                                                                                            |
| The count misses or repeats crossings | Check that the doorway area covers the threshold, the IN arrow or area points into the store, and every calibrated camera shows the same doorway. Review **Counting Windows** for the affected time. |
| **Window scoring failed**             | Read the error at the top of **Live Monitor** and check the Gemini key or service response. Temporary Gemini errors are retried; windows that still fail go to the **Review queue**.                 |

## Local installation

Install Bun and FFmpeg on the app host. Use Docker Compose for PostgreSQL, or use the built-in PGlite option for local development. Install `rsvg-convert` for the full doorway overlay on scored clips.

1. Copy `.env.example` to `.env`. Set persistent, separate values for `NUXT_BETTER_AUTH_SECRET` and `NUXT_APP_SECRET` using `openssl rand -hex 32` for each. Set `NUXT_PUBLIC_SITE_URL` to the exact origin you use in the browser, such as `http://localhost:3000`.
2. Set `NUXT_ADMIN_EMAIL` and `NUXT_ADMIN_PASSWORD` before the first launch. You can also set `NUXT_ADMIN_NAME`. The app creates an administrator at startup when one does not exist.
3. Install dependencies, start PostgreSQL, and run the app.

   ```sh
   bun install --frozen-lockfile
   docker compose up -d --wait postgres
   bun run dev
   ```

   Compose publishes PostgreSQL on port `5432`. For PGlite, set `DATABASE_DRIVER=pglite`, remove `DATABASE_URL`, and skip the Compose command.

4. Open the app origin and sign in. After the administrator is created, remove `NUXT_ADMIN_PASSWORD` from `.env`. Keep `NUXT_APP_SECRET` across restarts so the app can read saved RTSP credentials and the Gemini key.

### Development checks

```sh
bun run test
bun run typecheck
bun run lint
bun run fmt:check
bun run build
```

Use `bun run db:generate` after database schema changes and `bun run db:migrate` to apply migrations explicitly.
