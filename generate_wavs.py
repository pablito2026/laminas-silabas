import json
import re
import sys
import wave
from pathlib import Path

import pyttsx3

PROJECT_DIR = Path(__file__).resolve().parent
ACTIVITY_PATH = PROJECT_DIR / "data" / "activity.json"


def list_voices(engine: pyttsx3.Engine) -> None:
    voices = engine.getProperty("voices") or []
    for i, v in enumerate(voices):
        name = getattr(v, "name", "")
        print(f"[{i}] name={name} | id={v.id}")


def set_voice_by_index(engine: pyttsx3.Engine, idx: int) -> None:
    voices = engine.getProperty("voices") or []
    if idx < 0 or idx >= len(voices):
        raise ValueError(f"Índice de voz fuera de rango: {idx}. Usa --list-voices.")
    engine.setProperty("voice", voices[idx].id)


def pick_spanish_voice(engine: pyttsx3.Engine) -> None:
    voices = engine.getProperty("voices") or []
    preferred_tokens = ["spanish", "es-es", "es_es", "español", "espanol", "es-mx", "es_mx"]
    for v in voices:
        blob = f"{v.id} {getattr(v, 'name', '')}".lower()
        if any(tok in blob for tok in preferred_tokens):
            engine.setProperty("voice", v.id)
            return


def parse_args(argv: list[str]) -> dict:
    """
    Flags:
      --list-voices            Lista voces y sale
      --voice N                Selecciona voz por índice N
      --force                  Regenera WAV aunque ya existan
      --rate N                 Velocidad (default 150)
      --volume X               Volumen 0.0-1.0 (default 1.0)
      --pad-ms N               Silencio final añadido al WAV (default 250 ms)
    """
    args = {
        "list_voices": False,
        "voice_index": None,
        "force": False,
        "rate": 150,
        "volume": 1.0,
        "pad_ms": 250,
    }

    if "--list-voices" in argv:
        args["list_voices"] = True

    if "--force" in argv:
        args["force"] = True

    if "--voice" in argv:
        i = argv.index("--voice")
        args["voice_index"] = int(argv[i + 1])

    if "--rate" in argv:
        i = argv.index("--rate")
        args["rate"] = int(argv[i + 1])

    if "--volume" in argv:
        i = argv.index("--volume")
        args["volume"] = float(argv[i + 1])

    if "--pad-ms" in argv:
        i = argv.index("--pad-ms")
        args["pad_ms"] = int(argv[i + 1])

    return args


def load_activity() -> dict:
    if not ACTIVITY_PATH.exists():
        raise FileNotFoundError(f"No encuentro {ACTIVITY_PATH}")
    return json.loads(ACTIVITY_PATH.read_text(encoding="utf-8"))


def append_silence_wav(path: Path, pad_ms: int) -> None:
    """
    Añade silencio REAL al final del WAV (en frames cero).
    Esto evita cortes del final al exportar desde TTS.
    """
    if pad_ms <= 0 or not path.exists():
        return

    try:
        with wave.open(str(path), "rb") as r:
            params = r.getparams()
            frames = r.readframes(r.getnframes())

        nchannels = params.nchannels
        sampwidth = params.sampwidth
        framerate = params.framerate

        pad_frames = int((pad_ms / 1000.0) * framerate)
        silence = b"\x00" * pad_frames * nchannels * sampwidth

        tmp = path.with_suffix(".tmp.wav")
        with wave.open(str(tmp), "wb") as w:
            w.setparams(params)
            w.writeframes(frames)
            w.writeframes(silence)

        tmp.replace(path)
    except Exception:
        return


def generate_wav(engine: pyttsx3.Engine, text_to_speak: str, out_path: Path, force: bool, pad_ms: int) -> None:
    if out_path.exists() and out_path.stat().st_size > 0 and not force:
        return
    out_path.parent.mkdir(parents=True, exist_ok=True)
    engine.save_to_file(text_to_speak, str(out_path))


def syllable_to_speech(syl: str) -> str:
    """
    Sílabas: en vez de forzar 'ga.' (que en tu caso no funciona),
    usamos una PALABRA PORTADORA que empiece por esa sílaba.

    Así, el motor siempre pronuncia bien (porque es una palabra "real"/pronunciable),
    y tú trabajas la sílaba inicial.
    """
    raw = (syl or "").strip().upper()

    # Palabras portadoras (puedes ajustarlas cuando quieras)
    CARRIER_WORD = {
        "SE": "se.",
        "TOR": "tor.",
        "FA": "fa.",
        "CAC": "cac.",
        "LIN": "lin.",
        "CA": "ca.",
        "PIN": "pin.",

        # La que te falla:
        "GA": "ga.,",
    }

    if raw in CARRIER_WORD:
        return CARRIER_WORD[raw]

    # Fallback general para sílabas nuevas: algo pronunciable
    # (añadimos una vocal para evitar deletreo)
    return raw.lower() + "a."


def word_to_speech(word: str) -> str:
    """
    Para palabras completas: forzar un final claro.
    Además del punto, luego añadiremos silencio REAL en el WAV.
    """
    w = (word or "").strip().lower()
    return w + "."


def main() -> int:
    args = parse_args(sys.argv[1:])

    engine = pyttsx3.init()

    if args["list_voices"]:
        list_voices(engine)
        return 0

    try:
        if args["voice_index"] is not None:
            set_voice_by_index(engine, args["voice_index"])
        else:
            pick_spanish_voice(engine)
    except Exception as e:
        print(f"AVISO: no pude fijar la voz solicitada: {e}")

    engine.setProperty("rate", args["rate"])
    engine.setProperty("volume", args["volume"])

    activity = load_activity()
    items = activity.get("items", [])
    syllable_audios = activity.get("syllableAudios", {})

    if not isinstance(items, list) or not items:
        print("activity.json no tiene items válidos.")
        return 1
    if not isinstance(syllable_audios, dict):
        print("activity.json: syllableAudios no es un diccionario.")
        return 1

    # Rutas a postprocesar (añadir silencio) tras runAndWait
    to_pad: list[Path] = []

    # 1) Sílabas
    for syl, rel_path in syllable_audios.items():
        out = PROJECT_DIR / rel_path
        speak = syllable_to_speech(str(syl))
        if out.exists() and out.stat().st_size > 0 and not args["force"]:
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        engine.save_to_file(speak, str(out))
        to_pad.append(out)

    # 2) Palabras
    for it in items:
        word = str(it.get("word", "")).strip()
        rel_path = it.get("wordAudio")
        if not word or not rel_path:
            continue
        out = PROJECT_DIR / rel_path
        speak = word_to_speech(word)
        if out.exists() and out.stat().st_size > 0 and not args["force"]:
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        engine.save_to_file(speak, str(out))
        to_pad.append(out)

    # Ejecutar cola de síntesis
    engine.runAndWait()

    # Añadir silencio REAL al final de cada WAV generado
    for p in to_pad:
        append_silence_wav(p, args["pad_ms"])

    print(f"OK: WAV generados. Silencio final añadido: {args['pad_ms']} ms. (Usa --force para regenerar todos).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())