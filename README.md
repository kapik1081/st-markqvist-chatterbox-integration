# Chatterbox (markqvist) for SillyTavern

A simple extension allowing you to use markqvist/chatterbox_tts with automatic voices discovery and volume control in silly tavern.

1. Reload SillyTavern, open **Extensions → TTS**, and select **Chatterbox (markqvist)**.
2. Enable TTS and click **Reload** to populate the voice map. Select a default voice or assign voices to characters.
3. Use the **Volume** slider to adjust narration and voice previews.

The generation URL defaults to `localhost:8082/v1/audio/speech`. Voice discovery defaults to `/v1/voices` on the same host and uses the model metadata returned for each voice. You can point discovery at `/v1/audio/voices` for a simple list of voice IDs and let the server choose the model. Each URL can be edited independently. This extension might work with other self hosted TTS servers if you point both to right endpoints. Click **Reload** after changing the discovery URL or adding voices on the server.
