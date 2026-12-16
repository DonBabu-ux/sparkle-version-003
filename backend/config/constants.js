// The app's env lives at backend/.env. dotenv's default path is the process
// cwd, which is the repo root for `npm test` and CI (and the root has no
// .env), so the plain call left JWT_SECRET unset and every backend module
// refused to load. Resolve relative to this file so it is found from any cwd.
// Same convention as backend/scripts and the later migrations.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

// Fail fast: a missing/empty JWT_SECRET would otherwise silently fall back to a
// guessable literal, making issued tokens forgeable. Refuse to boot instead.
if (!process.env.JWT_SECRET) {
    throw new Error('FATAL: JWT_SECRET is not set. Refusing to start — set JWT_SECRET in .env (local) or the Render environment (prod).');
}

const jwtSecret = process.env.JWT_SECRET;
const SPARKLE_SYSTEM_USER_ID = process.env.SPARKLE_SYSTEM_USER_ID || 'd75fe3b5-7a45-4581-ab13-91934d8b54de';

const STORY_VIDEO_MAX_DURATION_SECONDS = Math.max(
    15,
    Number(process.env.STORY_VIDEO_MAX_DURATION_SECONDS) || 90
);
const STORY_VIDEO_SUPPORTED_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.webm', '.avi', '.mkv', '.mpg', '.mpeg', '.3gp', '.3gpp'];

module.exports = {
    JWT_SECRET: jwtSecret,
    SPARKLE_SYSTEM_USER_ID: SPARKLE_SYSTEM_USER_ID,
    PORT: process.env.PORT || 3001,
    NODE_ENV: process.env.NODE_ENV || 'development',
    STORY_VIDEO_MAX_DURATION_SECONDS,
    STORY_VIDEO_SUPPORTED_EXTENSIONS
};
