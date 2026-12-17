FROM node:22-alpine

WORKDIR /app

# tzdata so node-cron resolves a real zone. Without it every schedule silently
# runs on UTC, which is 8 hours off the audience this app is built for.
# ffmpeg makes the compressed offline copy of each voice-over (src/utils/transcode.util.ts).
RUN apk add --no-cache tzdata ffmpeg
ENV TZ=Asia/Manila

# Dependencies first, so a source-only change reuses this layer. prisma/ is
# copied with them because package.json's postinstall runs `prisma generate`,
# which needs the schema to exist before `yarn install` reaches it.
#
# yarn, not npm: package.json pins packageManager to yarn@1.22.22 and the
# lockfile is v1. --frozen-lockfile fails rather than silently resolving a
# different tree than CI tested.
COPY package.json yarn.lock ./
COPY prisma ./prisma
RUN yarn install --frozen-lockfile

COPY . .

# `yarn build` is `prisma generate && tsc`. The generate is repeated from
# postinstall on purpose: the first one ran against the schema alone, and a
# client generated before the source was copied is still correct, but this
# keeps the build honest if that ever stops being true.
RUN yarn build

# Documentation only — Docker does not enforce it. Must match PORT in
# src/config.ts (3001), which is also what the deploy publishes on loopback.
EXPOSE 3001

# Voice-over recordings land here (AUDIO_STORAGE_DIR, src/services/audio-storage.service.ts
# writes to the local filesystem). The deploy mounts a host directory over it:
# without one, every redeploy discards the uploads and leaves VoiceOver rows
# pointing at keys that no longer resolve.
VOLUME ["/app/storage"]

CMD ["node", "dist/server.js"]
