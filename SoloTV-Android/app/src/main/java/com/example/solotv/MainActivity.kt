package com.example.solotv

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)



        // Also intercept Service Worker requests (API 24+) so cdn.teveo.cu and tv.picta.cu are always proxied
        ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(request: WebResourceRequest?): WebResourceResponse? {
                val uri = request?.url ?: return null
                val host = uri.host ?: return null
                if (host.equals("cdn.teveo.cu", ignoreCase = true) || host.equals("tv.picta.cu", ignoreCase = true)) {
                    return proxyCubanStreamRequest(uri.toString(), host, request.method ?: "GET")
                }
                return null
            }
        })

        webView = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                allowFileAccess = true
                allowContentAccess = true
            }
            
            webViewClient = object : WebViewClient() {
                @Deprecated("Deprecated in Java")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                    view?.loadUrl(url ?: "")
                    return true
                }

                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return super.shouldInterceptRequest(view, request)
                    val host = uri.host ?: return super.shouldInterceptRequest(view, request)
                    if (host.equals("cdn.teveo.cu", ignoreCase = true) || host.equals("tv.picta.cu", ignoreCase = true)) {
                        return proxyCubanStreamRequest(uri.toString(), host, request.method ?: "GET")
                    }
                    return super.shouldInterceptRequest(view, request)
                }
            }
            
            webChromeClient = object : WebChromeClient() {}
            
            // Enable focusing for Android TV D-Pad/remote navigation
            isFocusable = true
            isFocusableInTouchMode = true

            addJavascriptInterface(object {
                @android.webkit.JavascriptInterface
                fun exitApp() {
                    runOnUiThread {
                        finish()
                    }
                }
            }, "Android")
        }

        setContentView(webView)
        hideSystemUI()
        webView.loadUrl("https://elect2404.github.io/SoloTV/")

        // Native back button intercepts to go back in WebView history
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })
    }
    private fun proxyCubanStreamRequest(urlStr: String, host: String, method: String): WebResourceResponse? {
        val corsHeaders = mutableMapOf(
            "Access-Control-Allow-Origin" to "*",
            "Access-Control-Allow-Methods" to "GET, OPTIONS",
            "Access-Control-Allow-Headers" to "*",
            "Cache-Control" to "no-cache"
        )

        if (method.equals("OPTIONS", ignoreCase = true)) {
            return WebResourceResponse(
                "text/plain",
                "utf-8",
                200,
                "OK",
                corsHeaders,
                ByteArrayInputStream(ByteArray(0))
            )
        }

        val isPicta = host.equals("tv.picta.cu", ignoreCase = true)
        val referer = if (isPicta) "https://www.picta.cu/" else "https://teveo.cu/"
        val origin = if (isPicta) "https://www.picta.cu" else "https://teveo.cu"

        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = true
                connectTimeout = 12000
                readTimeout = 15000
                setRequestProperty("Referer", referer)
                setRequestProperty("Origin", origin)
                setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                )
            }

            val code = conn.responseCode
            val reason = conn.responseMessage?.takeIf { it.isNotBlank() } ?: "OK"
            val rawStream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: ByteArrayInputStream(ByteArray(0)))
            val buffered = BufferedInputStream(rawStream)

            // Detect gzip either by Content-Encoding header or 0x1F 0x8B magic bytes
            buffered.mark(2)
            val b1 = buffered.read()
            val b2 = buffered.read()
            buffered.reset()

            val isGzip = (conn.contentEncoding?.contains("gzip", ignoreCase = true) == true) ||
                (b1 == 0x1F && b2 == 0x8B)
            val finalStream = if (isGzip) GZIPInputStream(buffered) else buffered

            val mimeType = when {
                urlStr.contains(".m3u8", ignoreCase = true) -> "application/vnd.apple.mpegurl"
                urlStr.contains(".ts", ignoreCase = true) -> "video/mp2t"
                else -> conn.contentType?.substringBefore(";")?.trim() ?: "application/octet-stream"
            }
            val isPlaylist = mimeType.contains("mpegurl") || urlStr.contains(".m3u8", ignoreCase = true)
            val encoding = if (isPlaylist || mimeType.startsWith("text/")) "utf-8" else null

            val responseStream = if (isPlaylist) {
                val bytes = finalStream.use { it.readBytes() }
                conn.disconnect()
                ByteArrayInputStream(bytes)
            } else {
                finalStream
            }

            WebResourceResponse(mimeType, encoding, code, reason, corsHeaders, responseStream)
        } catch (_: Exception) {
            null
        }
    }

    private fun hideSystemUI() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_FULLSCREEN
        )
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemUI()
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            onBackPressedDispatcher.onBackPressed()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }
}
