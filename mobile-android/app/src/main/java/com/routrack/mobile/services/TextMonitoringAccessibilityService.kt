package com.routrack.mobile.services

import android.accessibilityservice.AccessibilityService
import android.content.pm.PackageManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.empresa.routrack.data.repository.RepositoryProvider
import com.empresa.routrack.data.repository.TextInteractionRepository
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap

/**
 * Sesión de monitoreo activa asociada a una jornada y vendedor.
 */
internal data class TrackingSession(
    val shiftId: String,
    val vendedorId: String
)

/**
 * Representación inmutable y desacoplada de un evento de accesibilidad relevante.
 */
internal data class AccessibilityTextEvent(
    val eventType: Int,
    val packageName: String?,
    val text: String,
    val isPassword: Boolean,
    val windowId: Int = -1,
    val className: String? = null
)

/**
 * Estado pendiente de una sesión de escritura en curso antes de su persistencia.
 */
internal data class PendingTextSession(
    val shiftId: String,
    val vendedorId: String,
    val packageName: String,
    val appLabel: String,
    val text: String,
    val timestamp: Long,
    val windowId: Int = -1,
    val sourceClassName: String? = null
)

/**
 * Coordinador puro de agrupación (debounce), detección de envío/limpieza de campo,
 * cambio de ventana/foco y filtrado de ruido para eventos de texto.
 */
internal class TextInteractionBuffer(
    private val repository: TextInteractionRepository,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val debounceDelayMs: Long = DEFAULT_DEBOUNCE_MS,
    private val timeProvider: () -> Long = { System.currentTimeMillis() },
    private val appLabelResolver: (String) -> String = { it },
    private val ownPackageProvider: () -> String? = { null }
) {
    private val serviceScope = CoroutineScope(SupervisorJob() + ioDispatcher)
    private val stateLock = Any()

    private var pendingSession: PendingTextSession? = null
    private var debounceJob: Job? = null

    fun onEvent(event: AccessibilityTextEvent, trackingSession: TrackingSession?) {
        if (event.eventType != AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED &&
            event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            event.eventType != AccessibilityEvent.TYPE_VIEW_FOCUSED
        ) {
            return
        }

        if (trackingSession == null) {
            clearPending()
            return
        }

        if (event.isPassword) return

        val packageName = event.packageName?.takeIf { it.isNotBlank() } ?: return
        if (shouldIgnorePackage(packageName, ownPackageProvider())) return

        when (event.eventType) {
            AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED ->
                handleTextChanged(event, packageName, trackingSession)
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ->
                handleWindowOrFocusChanged(event, packageName, isWindowStateChange = true)
            AccessibilityEvent.TYPE_VIEW_FOCUSED ->
                handleWindowOrFocusChanged(event, packageName, isWindowStateChange = false)
        }
    }

    fun flushPending() {
        val sessionToFlush = synchronized(stateLock) {
            debounceJob?.cancel()
            debounceJob = null
            val current = pendingSession
            pendingSession = null
            current
        }
        sessionToFlush?.let { flushAsync(it) }
    }

    fun clearPending() {
        synchronized(stateLock) {
            debounceJob?.cancel()
            debounceJob = null
            pendingSession = null
        }
    }

    fun shutdown() {
        val sessionToFlush = synchronized(stateLock) {
            debounceJob?.cancel()
            debounceJob = null
            val current = pendingSession
            pendingSession = null
            current
        }
        if (sessionToFlush != null) {
            CoroutineScope(SupervisorJob() + ioDispatcher).launch {
                persistSession(sessionToFlush)
            }
        }
        serviceScope.cancel()
    }

    private fun handleTextChanged(
        event: AccessibilityTextEvent,
        packageName: String,
        trackingSession: TrackingSession
    ) {
        val trimmedText = event.text.trim()
        var sessionToFlush: PendingTextSession? = null

        synchronized(stateLock) {
            val current = pendingSession
            if (current != null && current.packageName != packageName) {
                debounceJob?.cancel()
                debounceJob = null
                pendingSession = null
                sessionToFlush = current
            }

            val activePending = pendingSession
            if (activePending != null && activePending.packageName == packageName) {
                if (trimmedText.length <= 1) {
                    // Reducción drástica o campo vacío tras texto válido: asumir envío/limpieza
                    debounceJob?.cancel()
                    debounceJob = null
                    pendingSession = null
                    sessionToFlush = activePending
                } else if (trimmedText.length >= MIN_TEXT_LENGTH) {
                    updatePendingLocked(
                        trackingSession = trackingSession,
                        packageName = packageName,
                        text = trimmedText,
                        windowId = event.windowId,
                        sourceClassName = event.className
                    )
                }
            } else if (trimmedText.length >= MIN_TEXT_LENGTH) {
                updatePendingLocked(
                    trackingSession = trackingSession,
                    packageName = packageName,
                    text = trimmedText,
                    windowId = event.windowId,
                    sourceClassName = event.className
                )
            }
        }

        sessionToFlush?.let { flushAsync(it) }
    }

    private fun handleWindowOrFocusChanged(
        event: AccessibilityTextEvent,
        packageName: String,
        isWindowStateChange: Boolean
    ) {
        val trimmedText = event.text.trim()
        val sessionToFlush = synchronized(stateLock) {
            val current = pendingSession ?: return@synchronized null
            val isDifferentContext = when {
                current.packageName != packageName -> true
                current.windowId != -1 && event.windowId != -1 && current.windowId != event.windowId -> true
                isWindowStateChange -> true
                event.className != null &&
                    current.sourceClassName != null &&
                    event.className != current.sourceClassName -> true
                trimmedText != current.text -> true
                else -> false
            }

            if (isDifferentContext) {
                debounceJob?.cancel()
                debounceJob = null
                pendingSession = null
                current
            } else {
                null
            }
        }

        sessionToFlush?.let { flushAsync(it) }
    }

    private fun updatePendingLocked(
        trackingSession: TrackingSession,
        packageName: String,
        text: String,
        windowId: Int,
        sourceClassName: String?
    ) {
        debounceJob?.cancel()
        val updated = PendingTextSession(
            shiftId = trackingSession.shiftId,
            vendedorId = trackingSession.vendedorId,
            packageName = packageName,
            appLabel = appLabelResolver(packageName),
            text = text,
            timestamp = timeProvider(),
            windowId = windowId,
            sourceClassName = sourceClassName
        )
        pendingSession = updated
        debounceJob = serviceScope.launch {
            delay(debounceDelayMs)
            val readyToFlush = synchronized(stateLock) {
                if (pendingSession === updated) {
                    pendingSession = null
                    debounceJob = null
                    updated
                } else {
                    null
                }
            }
            readyToFlush?.let { persistSession(it) }
        }
    }

    private fun flushAsync(session: PendingTextSession) {
        serviceScope.launch {
            persistSession(session)
        }
    }

    private suspend fun persistSession(session: PendingTextSession) {
        withContext(NonCancellable) {
            repository.recordTextInteraction(
                shiftId = session.shiftId,
                vendedorId = session.vendedorId,
                packageName = session.packageName,
                appLabel = session.appLabel,
                text = session.text,
                timestamp = session.timestamp
            )
        }
    }

    companion object {
        internal const val DEFAULT_DEBOUNCE_MS = 2_500L
        internal const val MIN_TEXT_LENGTH = 3

        private val IGNORED_PACKAGES = setOf(
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.android.keyguard",
            "com.empresa.routrack",
            "com.routrack.mobile",
            "com.google.android.inputmethod.latin",
            "com.samsung.android.honeyboard",
            "com.swiftkey",
            "com.touchtype.swiftkey",
            "com.swiftkey.swiftkeyconfigurator",
            "com.android.inputmethod.latin",
            "com.nuance.swype.dtc",
            "com.jb.emoji.gokeyboard",
            "com.syntellia.fleksy.keyboard"
        )

        private val IGNORED_PACKAGE_KEYWORDS = listOf(
            "inputmethod",
            "honeyboard",
            "swiftkey",
            "keyboard"
        )

        internal fun shouldIgnorePackage(
            packageName: String,
            ownPackageName: String? = null
        ): Boolean {
            val normalized = packageName.trim().lowercase()
            if (normalized.isEmpty()) return true
            if (!ownPackageName.isNullOrBlank() && normalized == ownPackageName.trim().lowercase()) {
                return true
            }
            if (normalized in IGNORED_PACKAGES) return true
            return IGNORED_PACKAGE_KEYWORDS.any { keyword -> normalized.contains(keyword) }
        }
    }
}

/**
 * Servicio Nativo de Accesibilidad de Android para el monitoreo y auditoría
 * de acuerdos y condiciones comerciales redactadas en aplicaciones de mensajería (TASK-030).
 *
 * Salvaguardas Estrictas de Privacidad y Cumplimiento Normativo (docs/SECURITY.md § 7.3):
 * 1. Límite Temporal Estricto: Opera ÚNICAMENTE mientras exista una jornada laboral activa
 *    (TrackingForegroundService.isTracking.value == true). Al finalizar la jornada, se omiten todos los eventos.
 * 2. Filtro Criptográfico de Contraseñas: Se descarta de forma absoluta e ineludible cualquier nodo o evento
 *    donde isPassword == true o la fuente señale campos de credenciales/contraseñas.
 * 3. Filtrado de Paquetes Propios y Teclados del Sistema: Evita auto-rastreo o captura circular de eventos del propio agente.
 * 4. Cifrado en Reposo: Los registros capturados se persisten a través de TextInteractionRepository en base de datos
 *    SQLite cifrada con SQLCipher (AES-256) y encadenamiento HMAC-SHA256.
 */
class TextMonitoringAccessibilityService @JvmOverloads constructor(
    private val repositoryOverride: TextInteractionRepository? = null
) : AccessibilityService() {

    private val appLabelCache = ConcurrentHashMap<String, String>()

    private val repository: TextInteractionRepository by lazy {
        repositoryOverride ?: RepositoryProvider.getTextInteractionRepository(applicationContext)
    }

    internal val textBuffer: TextInteractionBuffer by lazy {
        TextInteractionBuffer(
            repository = repository,
            appLabelResolver = ::resolveAppLabel,
            ownPackageProvider = {
                runCatching { applicationContext?.packageName }.getOrNull()
            }
        )
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return

        val eventType = event.eventType
        if (eventType != AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED &&
            eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            eventType != AccessibilityEvent.TYPE_VIEW_FOCUSED
        ) {
            return
        }

        // Límite Temporal Estricto: Comprobar jornada activa antes de inspeccionar nodos
        val trackingSession = resolveActiveTrackingSession()
        if (trackingSession == null) {
            textBuffer.clearPending()
            return
        }

        // Filtrado de paquetes propios, sistema y teclados comunes
        val packageName = event.packageName?.toString() ?: return
        val ownPackage = runCatching { applicationContext?.packageName }.getOrNull()
        if (TextInteractionBuffer.shouldIgnorePackage(packageName, ownPackage)) {
            return
        }

        // Filtro Criptográfico Absoluto de Contraseñas y Credenciales
        if (isPasswordField(event)) {
            return
        }

        val textContent = event.text?.joinToString(" ").orEmpty()
        textBuffer.onEvent(
            event = AccessibilityTextEvent(
                eventType = eventType,
                packageName = packageName,
                text = textContent,
                isPassword = false,
                windowId = event.windowId,
                className = event.className?.toString()
            ),
            trackingSession = trackingSession
        )
    }

    override fun onInterrupt() {
        textBuffer.flushPending()
    }

    override fun onDestroy() {
        super.onDestroy()
        textBuffer.shutdown()
    }

    private fun resolveActiveTrackingSession(): TrackingSession? {
        val isTrackingActive = com.empresa.routrack.service.LocationForegroundService.isTracking.value ||
            TrackingForegroundService.isTracking.value
        if (!isTrackingActive) return null

        val activeShiftId = com.empresa.routrack.service.LocationForegroundService.activeJornadaId.value
            ?: TrackingForegroundService.activeJornadaId.value
            ?: return null

        val activeSellerId = com.empresa.routrack.service.LocationForegroundService.activeVendedorId.value
            ?: TrackingForegroundService.activeVendedorId.value
            ?: "vendedor_desconocido"

        return TrackingSession(
            shiftId = activeShiftId,
            vendedorId = activeSellerId
        )
    }

    /**
     * Evalúa si el evento o su nodo de origen corresponden a un campo de contraseña o credenciales.
     */
    @Suppress("DEPRECATION")
    internal fun isPasswordField(event: AccessibilityEvent): Boolean {
        if (event.isPassword) return true

        val source: AccessibilityNodeInfo? = try {
            event.source
        } catch (_: Exception) {
            null
        }

        return try {
            source?.isPassword == true
        } finally {
            try {
                source?.recycle()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Resuelve el nombre visible de la app a partir del package name.
     */
    internal fun resolveAppLabel(packageName: String): String {
        return appLabelCache.getOrPut(packageName) {
            try {
                val pm = applicationContext.packageManager
                val appInfo = pm.getApplicationInfo(packageName, PackageManager.GET_META_DATA)
                pm.getApplicationLabel(appInfo).toString()
            } catch (_: Exception) {
                packageName
            }
        }
    }
}
