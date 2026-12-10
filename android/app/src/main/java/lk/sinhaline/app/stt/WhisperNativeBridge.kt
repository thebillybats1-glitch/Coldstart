package lk.sinhaline.app.stt

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Low-level JNI bridge to `libsinhaline_whisper.so` (`whisper.cpp` via Android NDK).
 * Fails softly if the native library is not compiled into the APK yet.
 */
object WhisperNativeBridge {
    private val libraryLoaded: Boolean = try {
        System.loadLibrary("sinhaline_whisper")
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    fun isReady(): Boolean {
        if (!libraryLoaded) return false
        return try {
            isWhisperCppLinked()
        } catch (_: UnsatisfiedLinkError) {
            false
        }
    }

    fun statusNote(): String? {
        if (!libraryLoaded) {
            return "Native library libsinhaline_whisper.so is not loaded in this build."
        }
        if (!isReady()) {
            return "whisper.cpp source was not present at NDK build time. Clone whisper.cpp into android/app/src/main/cpp/whisper.cpp and rebuild."
        }
        return null
    }

    external fun isWhisperCppLinked(): Boolean
    external fun initContext(modelPath: String): Long
    external fun freeContext(contextPtr: Long)
    external fun transcribePcm(
        contextPtr: Long,
        pcmSamples: FloatArray,
        language: String,
        threads: Int
    ): String

    data class DecodedWav(
        val pcm16k: FloatArray,
        val durationSec: Double
    )

    /**
     * Parses a 16-bit PCM RIFF/WAVE byte array into normalized mono Float32 samples (`-1f..1f`).
     * Handles arbitrary chunk ordering (`fmt `, optional `LIST`/`JUNK`, `data`) and downmixes
     * multi-channel PCM to mono if needed.
     */
    fun decodeWavToMonoFloat(wavBytes: ByteArray): DecodedWav {
        require(wavBytes.size >= 44) { "WAV payload is too short (${wavBytes.size} bytes)." }
        val buf = ByteBuffer.wrap(wavBytes).order(ByteOrder.LITTLE_ENDIAN)

        val riff = String(wavBytes, 0, 4, Charsets.US_ASCII)
        val wave = String(wavBytes, 8, 4, Charsets.US_ASCII)
        require(riff == "RIFF" && wave == "WAVE") {
            "Invalid WAV header (expected RIFF/WAVE)."
        }

        var audioFormat = 1
        var numChannels = 1
        var sampleRate = 16_000
        var bitsPerSample = 16
        var dataOffset = -1
        var dataSize = 0

        var offset = 12
        while (offset + 8 <= wavBytes.size) {
            val chunkId = String(wavBytes, offset, 4, Charsets.US_ASCII)
            val chunkSize = buf.getInt(offset + 4)
            val chunkStart = offset + 8
            if (chunkSize < 0 || chunkStart + chunkSize > wavBytes.size) {
                break
            }

            when (chunkId) {
                "fmt " -> {
                    require(chunkSize >= 16) { "Truncated WAV fmt chunk." }
                    audioFormat = buf.getShort(chunkStart).toInt() and 0xFFFF
                    numChannels = buf.getShort(chunkStart + 2).toInt() and 0xFFFF
                    sampleRate = buf.getInt(chunkStart + 4)
                    bitsPerSample = buf.getShort(chunkStart + 14).toInt() and 0xFFFF
                }
                "data" -> {
                    dataOffset = chunkStart
                    dataSize = chunkSize
                    break
                }
            }

            // WAV chunks are word-aligned (padded to even byte boundary)
            offset = chunkStart + chunkSize + (chunkSize and 1)
        }

        require(audioFormat == 1) { "Only uncompressed PCM WAV (format=1) is supported." }
        require(bitsPerSample == 16) { "Only 16-bit PCM WAV is supported (got $bitsPerSample-bit)." }
        require(numChannels >= 1 && sampleRate > 0) { "Invalid WAV channel/sample rate metadata." }
        require(dataOffset >= 0 && dataSize > 0) { "WAV audio contains no PCM data chunk." }

        val bytesPerFrame = numChannels * 2
        val totalFrames = dataSize / bytesPerFrame
        val mono = FloatArray(totalFrames)

        var pos = dataOffset
        for (i in 0 until totalFrames) {
            var sum = 0f
            for (ch in 0 until numChannels) {
                val sample = buf.getShort(pos).toInt()
                sum += sample / 32768.0f
                pos += 2
            }
            mono[i] = (sum / numChannels).coerceIn(-1.0f, 1.0f)
        }

        val pcm16k = if (sampleRate == 16_000) {
            mono
        } else {
            resampleLinear(mono, sampleRate, 16_000)
        }

        val durationSec = pcm16k.size.toDouble() / 16_000.0
        return DecodedWav(pcm16k = pcm16k, durationSec = durationSec)
    }

    private fun resampleLinear(input: FloatArray, fromRate: Int, toRate: Int): FloatArray {
        if (input.isEmpty() || fromRate == toRate) return input
        val outLen = ((input.size.toLong() * toRate) / fromRate).toInt().coerceAtLeast(1)
        val out = FloatArray(outLen)
        val ratio = fromRate.toDouble() / toRate.toDouble()
        for (i in 0 until outLen) {
            val srcPos = i * ratio
            val idx = srcPos.toInt().coerceIn(0, input.lastIndex)
            val nextIdx = (idx + 1).coerceAtMost(input.lastIndex)
            val frac = (srcPos - idx).toFloat()
            out[i] = input[idx] + (input[nextIdx] - input[idx]) * frac
        }
        return out
    }
}
