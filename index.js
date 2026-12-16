/* eslint-env browser, jquery */
/* global toastr */
import { getPreviewString, registerTtsProvider, saveTtsProviderSettings } from '/scripts/extensions/tts/index.js';

const PROVIDER_NAME = 'Chatterbox (markqvist)';
const DEFAULT_SERVER = 'localhos:8082';
const DEFAULT_SETTINGS = {
    speechUrl: `${DEFAULT_SERVER}/v1/audio/speech`,
    voicesUrl: `${DEFAULT_SERVER}/v1/voices`,
    volume: 100,
};

async function request(endpoint, label, options) {
    let url;
    try {
        url = new URL(endpoint);
    } catch {
        throw new Error(`Enter a valid Chatterbox ${label} URL.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(`The Chatterbox ${label} URL must use HTTP or HTTPS.`);
    }

    let response;
    try {
        response = await fetch(url, options);
    } catch (error) {
        throw new Error(`Could not reach the Chatterbox ${label} endpoint.`, { cause: error });
    }
    if (!response.ok) {
        throw new Error(`Chatterbox ${label} returned HTTP ${response.status}.`);
    }
    return response;
}

class ChatterboxTtsProvider {
    settings = { ...DEFAULT_SETTINGS, voiceMap: {} };
    voices = [];
    voiceRequest = null;
    previewAudio = new Audio();
    previewController = null;
    previewUrl = null;
    playbackAudio = null;
    previousVolume = 1;

    get settingsHtml() {
        return `
            <label for="markqvist_chatterbox_speech">Generation URL</label>
            <input id="markqvist_chatterbox_speech" class="text_pole" type="url" spellcheck="false">
            <label for="markqvist_chatterbox_voices">Voice discovery URL</label>
            <input id="markqvist_chatterbox_voices" class="text_pole" type="url" spellcheck="false"
                aria-describedby="markqvist_chatterbox_voices_hint">
            <small id="markqvist_chatterbox_voices_hint">Use /v1/voices or /v1/audio/voices. Click Reload to refresh voices.</small>
            <label for="markqvist_chatterbox_volume">Volume <output id="markqvist_chatterbox_volume_value"></output></label>
            <input id="markqvist_chatterbox_volume" type="range" min="0" max="100" step="1">
        `;
    }

    loadSettings(settings) {
        this.settings = { ...this.settings, ...settings };
        const volume = Number(this.settings.volume);
        this.settings.volume = Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : DEFAULT_SETTINGS.volume;

        const bindUrl = (selector, key) => {
            const input = $(selector);
            input.val(this.settings[key]).on('change', () => {
                this.settings[key] = String(input.val()).trim();
                saveTtsProviderSettings();
            });
        };
        bindUrl('#markqvist_chatterbox_speech', 'speechUrl');
        bindUrl('#markqvist_chatterbox_voices', 'voicesUrl');

        const updateVolume = () => {
            $('#markqvist_chatterbox_volume_value').text(`${this.settings.volume}%`);
            this.applyVolume();
        };
        const slider = $('#markqvist_chatterbox_volume');
        slider.val(this.settings.volume).on('input', () => {
            this.settings.volume = Number(slider.val());
            updateVolume();
            saveTtsProviderSettings();
        });
        updateVolume();
        if (slider.length) {
            // Start discovery even before TTS is enabled. Readiness reports errors when enabled.
            this.loadVoices().catch(() => {});
        }
    }

    applyVolume() {
        const volume = this.settings.volume / 100;
        this.previewAudio.volume = volume;
        const audio = document.getElementById('tts_audio');
        if (audio instanceof HTMLAudioElement) {
            if (this.playbackAudio !== audio) {
                this.playbackAudio = audio;
                this.previousVolume = audio.volume;
            }
            audio.volume = volume;
        }
    }

    async checkReady() {
        this.applyVolume();
        await this.loadVoices();
    }

    async onRefreshClick() {
        this.voiceRequest = null;
        await this.loadVoices();
    }

    fetchTtsVoiceObjects() {
        return this.voices;
    }

    loadVoices() {
        const endpoint = this.settings.voicesUrl;
        if (this.voiceRequest?.endpoint !== endpoint) {
            const voices = this.discoverVoices(endpoint)
                .then(result => {
                    if (this.voiceRequest?.voices === voices) {
                        this.voices = result;
                    }
                    return result;
                })
                .catch(error => {
                    if (this.voiceRequest?.voices === voices) {
                        this.voiceRequest = null;
                    }
                    throw error;
                });
            this.voiceRequest = { endpoint, voices };
        }
        return this.voiceRequest.voices;
    }

    async discoverVoices(endpoint) {
        const response = await request(endpoint, 'voice discovery', { signal: AbortSignal.timeout(10000) });
        const data = await response.json().catch(() => {
            throw new Error('Chatterbox voice discovery returned invalid JSON.');
        });
        const entries = Array.isArray(data) ? data : data?.voices;
        if (!Array.isArray(entries)) {
            throw new Error('Chatterbox returned an invalid voice list.');
        }

        const voices = new Map();
        for (const entry of entries) {
            const id = typeof entry === 'string' ? entry : entry?.voice_id;
            if (typeof id !== 'string' || id.length === 0) {
                throw new Error('Chatterbox returned a voice without an ID.');
            }
            // SillyTavern also uses these fields in the voice preview popup's HTML.
            const voiceId = encodeURIComponent(id).replaceAll('\'', '%27');
            const name = id.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
            const model = ['turbo', 'base', 'multilingual'].includes(entry?.model_type)
                ? `chatterbox-${entry.model_type}`
                : undefined;
            voices.set(voiceId, { name, voice_id: voiceId, model });
        }
        return [...voices.values()];
    }

    getVoice(voiceName) {
        const voice = this.voices.find(voice => voice.name === voiceName);
        if (!voice) {
            throw new Error('The selected Chatterbox voice is no longer available. Reload the voice list and select a voice.');
        }
        return voice;
    }

    generateTts(text, voiceId) {
        this.applyVolume();
        return this.fetchSpeech(text, voiceId);
    }

    fetchSpeech(text, voiceId, signal) {
        const voice = this.voices.find(voice => voice.voice_id === voiceId);
        return request(this.settings.speechUrl, 'generation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                input: text,
                voice: decodeURIComponent(voiceId),
                model: voice?.model,
                response_format: 'wav',
            }),
            signal,
        });
    }

    async previewTtsVoice(voiceId) {
        this.previewController?.abort();
        this.clearPreview();
        const controller = new AbortController();
        this.previewController = controller;

        try {
            const response = await this.fetchSpeech(getPreviewString('en-US'), voiceId, controller.signal);
            const audio = await response.blob();
            if (controller.signal.aborted) {
                return;
            }
            this.previewUrl = URL.createObjectURL(audio);
            this.previewAudio.src = this.previewUrl;
            this.previewAudio.onended = () => this.clearPreview();
            await this.previewAudio.play();
        } catch (error) {
            if (!controller.signal.aborted) {
                this.clearPreview();
                toastr.error(error.message, 'Chatterbox voice preview');
            }
        }
    }

    clearPreview() {
        this.previewAudio.pause();
        this.previewAudio.removeAttribute('src');
        if (this.previewUrl) {
            URL.revokeObjectURL(this.previewUrl);
            this.previewUrl = null;
        }
    }

    dispose() {
        this.previewController?.abort();
        this.clearPreview();
        if (this.playbackAudio) {
            this.playbackAudio.volume = this.previousVolume;
        }
    }
}

export function init() {
    // Load before the built-in TTS controls so saved provider selections resolve at startup.
    registerTtsProvider(PROVIDER_NAME, ChatterboxTtsProvider);
}
