package dev.freeranger.forma.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size as Area
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.util.concurrent.Executors

/** The camera, for the code on the server's screen. Without the camera: how to allow it, or do without. */
@Composable
fun ScanScreen(problem: String?, busy: Boolean, onBack: () -> Unit, onType: () -> Unit, onFound: (String) -> Unit) {
    val context = LocalContext.current
    fun granted() = context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var allowed by remember { mutableStateOf(granted()) }
    var refused by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(RequestPermission()) {
        allowed = it
        refused = !it
    }
    LaunchedEffect(Unit) { if (!allowed) ask.launch(Manifest.permission.CAMERA) }
    // Back from the app's settings.
    LifecycleResumeEffect(Unit) {
        if (granted()) allowed = true
        onPauseOrDispose {}
    }
    when {
        allowed -> Camera(problem, busy, onBack, onType, onFound)
        refused -> Page {
            Bar("Scan code", onBack)
            Text("Forma needs the camera to read the code on your server's screen. You can also type that computer's name.", Modifier.weight(1f), color = LocalColors.current.muted)
            Button("Open app settings", { context.startActivity(appSettings(context)) }, Modifier.fillMaxWidth())
            Spacer(Modifier.height(10.dp))
            Button("Type the name instead", onType, Modifier.fillMaxWidth(), Look.Secondary)
            Spacer(Modifier.height(16.dp))
        }
        // Android's own question is up.
        else -> Box(Modifier.fillMaxSize().background(Color.Black))
    }
}

private fun appSettings(context: Context) = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))

@Composable
private fun Camera(problem: String?, busy: Boolean, onBack: () -> Unit, onType: () -> Unit, onFound: (String) -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val waiting by rememberUpdatedState(!busy)
    val found by rememberUpdatedState(onFound)
    var broken by remember { mutableStateOf(false) }
    val view = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    val worker = remember { Executors.newSingleThreadExecutor() }
    val use = remember { mutableStateOf<ProcessCameraProvider?>(null) }
    LaunchedEffect(Unit) {
        // A code works once: the same one isn't tried again while it's still in view.
        var tried: String? = null
        val sharp = ResolutionSelector.Builder()
            .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
            .build()
        val reader = QrReader()
        val analysis = ImageAnalysis.Builder().setResolutionSelector(sharp).build()
        analysis.setAnalyzer(worker) { image ->
            val text = image.use { it.planes[0].run { reader.read(buffer, rowStride, image.width, image.height) } }
            if (text != null) {
                view.post {
                    if (waiting && text != tried) {
                        tried = text
                        found(text)
                    }
                }
            }
        }
        val preview = Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }
        try {
            val provider = ProcessCameraProvider.awaitInstance(context)
            val lens = if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
            provider.unbindAll()
            provider.bindToLifecycle(owner, lens, preview, analysis)
            use.value = provider
        } catch (_: Exception) {
            // No camera, or something else has it.
            broken = true
        }
    }
    DisposableEffect(Unit) {
        onDispose {
            use.value?.unbindAll()
            worker.shutdown()
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (!broken) AndroidView({ view }, Modifier.fillMaxSize())
        Finder()
        Column(
            Modifier.align(Alignment.TopCenter).windowInsetsPadding(WindowInsets.safeDrawing).widthIn(max = 480.dp).fillMaxSize().padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth().padding(top = 8.dp)) { IconButton(Icons.Back, "Back", onBack, Modifier.offset(x = (-13).dp), Color.White, Color(0x33FFFFFF)) }
            Column(Modifier.weight(1f).fillMaxWidth(), Arrangement.Bottom, Alignment.CenterHorizontally) {
                Text(
                    when {
                        busy -> "Connecting…"
                        broken -> "The camera can't be used right now."
                        problem != null -> problem
                        else -> "Point it at the code on your server's screen"
                    },
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = Color.White,
                    align = TextAlign.Center,
                )
            }
            Spacer(Modifier.height(20.dp))
            Button("Type the name instead", onType, Modifier.fillMaxWidth(), Look.Glass)
            Spacer(Modifier.height(16.dp))
        }
    }
}

/** Everything but the middle, darkened: that's where the code goes. */
@Composable
private fun Finder() {
    Canvas(Modifier.fillMaxSize().graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }) {
        drawRect(Color(0x99000000))
        val side = minOf(size.width * 0.68f, size.height * 0.42f, 300.dp.toPx())
        val at = Offset((size.width - side) / 2, (size.height - side) * 0.42f)
        val round = CornerRadius(20.dp.toPx())
        drawRoundRect(Color.Black, at, Area(side, side), round, blendMode = BlendMode.Clear)
        drawRoundRect(Color.White, at, Area(side, side), round, style = Stroke(2.dp.toPx()))
    }
}
