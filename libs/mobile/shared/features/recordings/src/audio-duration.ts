import { createAudioPlayer } from 'expo-audio';

/**
 * Reads the duration of a local audio file so the imported recording shows a real
 * length instead of 0:00. The player loads asynchronously, so poll briefly and
 * fall back to 0 when the container cannot report a duration.
 */
export async function readAudioDuration(uri: string, timeoutMs = 3000): Promise<number> {
  let player: ReturnType<typeof createAudioPlayer> | null = null;

  try {
    player = createAudioPlayer({ uri });
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (player.duration > 0) {
        return Math.max(1, Math.round(player.duration));
      }

      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    return 0;
  } catch {
    return 0;
  } finally {
    try {
      player?.remove();
    } catch {
      // Best-effort cleanup.
    }
  }
}
