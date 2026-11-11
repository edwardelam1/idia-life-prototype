// Path: android/app/src/main/java/com/idia/life/plugins/biometric/IDIABiometricPlugin.kt
package com.idia.life.plugins.biometric

import android.os.Build
import android.util.Log
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Android counterpart of the iOS Secure Enclave bridge. Prompts the device
 * biometric (fingerprint / face) before an ACA consent hash may be generated,
 * and unlocks the session lock shield.
 */
@CapacitorPlugin(name = "IDIABiometric")
class IDIABiometricPlugin : Plugin() {

    private val TAG = "IDIABiometric"

    /**
     * Android 11+ (API 30): strong biometric, with the device PIN/pattern as fallback.
     * Android 9-10 (API 28-29) and older: AndroidX does not support the
     * "strong biometric OR device credential" combination and throws when the
     * prompt is built, so those versions use strong biometric only.
     */
    private fun deviceCredentialAllowed(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

    private fun allowedAuthenticators(): Int =
        if (deviceCredentialAllowed()) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        }

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        val manager = BiometricManager.from(context)
        val status = manager.canAuthenticate(allowedAuthenticators())
        val available = status == BiometricManager.BIOMETRIC_SUCCESS
        Log.d(TAG, "[BIOMETRIC_LOG] isAvailable -> $available (status=$status)")
        call.resolve(JSObject().put("available", available).put("status", status))
    }

    @PluginMethod
    fun authenticate(call: PluginCall) {
        Log.d(TAG, "[BIOMETRIC_LOG] BEGIN: authenticate")

        val activity = this.activity as? AppCompatActivity
        if (activity == null) {
            Log.e(TAG, "[BIOMETRIC_LOG] FAIL: host activity is not an AppCompatActivity")
            call.reject("BIOMETRIC_UNAVAILABLE")
            return
        }

        val title = call.getString("title") ?: "Confirm your identity"
        val subtitle = call.getString("subtitle") ?: "IDIA Sovereign Consent"

        activity.runOnUiThread {
            try {
                val executor = ContextCompat.getMainExecutor(activity)
                val prompt = BiometricPrompt(
                    activity,
                    executor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            Log.d(TAG, "[BIOMETRIC_LOG] END: authenticate SUCCESS")
                            call.resolve(JSObject().put("verified", true))
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            Log.e(TAG, "[BIOMETRIC_LOG] FAIL: error $errorCode $errString")
                            call.reject("BIOMETRIC_REJECTED: $errString")
                        }

                        override fun onAuthenticationFailed() {
                            Log.w(TAG, "[BIOMETRIC_LOG] Attempt failed - prompt still open")
                        }
                    }
                )

                val builder = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle)
                    .setAllowedAuthenticators(allowedAuthenticators())
                // A Cancel button is mandatory whenever the device credential is not offered.
                if (!deviceCredentialAllowed()) builder.setNegativeButtonText("Cancel")

                prompt.authenticate(builder.build())
            } catch (e: Exception) {
                // Never let a prompt configuration problem crash the app; report it to the web layer.
                Log.e(TAG, "[BIOMETRIC_LOG] FAIL: could not show prompt: ${e.message}")
                call.reject("BIOMETRIC_UNAVAILABLE: ${e.message}")
            }
        }
    }
}
