# Reglas ProGuard / R8 para ROUTRACK Mobile

# Atributos generales requeridos por reflexión, anotaciones y corrutinas
-keepattributes *Annotation*, InnerClasses, Signature, SourceFile, LineNumberTable

# SQLCipher y SQLite
-keep class net.sqlcipher.** { *; }
-keep class net.sqlcipher.database.** { *; }
-keep class androidx.sqlite.** { *; }
-dontwarn net.sqlcipher.**

# Room Database
-keep class * extends androidx.room.RoomDatabase { *; }
-keep class androidx.room.** { *; }
-keep class com.empresa.routrack.data.local.** { *; }
-dontwarn androidx.room.paging.**

# Kotlinx Serialization
-dontnote kotlinx.serialization.**
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.empresa.routrack.**$$serializer { *; }
-keep,includedescriptorclasses class com.routrack.mobile.**$$serializer { *; }
-keep,includedescriptorclasses class io.github.jan.supabase.**$$serializer { *; }
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
    @kotlinx.serialization.SerialName <fields>;
}
-keepclassmembers class com.empresa.routrack.** {
    *** Companion;
}
-keepclassmembers class com.routrack.mobile.** {
    *** Companion;
}
-keepclasseswithmembers class com.empresa.routrack.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class com.routrack.mobile.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep @kotlinx.serialization.Serializable class * { *; }

# Supabase Kotlin SDK (postgrest-kt, gotrue-kt, realtime-kt)
-keep class io.github.jan.supabase.** { *; }
-dontwarn io.github.jan.supabase.**

# Ktor Client & Coroutines
-keep class io.ktor.** { *; }
-keep class kotlinx.coroutines.** { *; }
-dontwarn io.ktor.**
-dontwarn kotlinx.coroutines.**
-dontwarn org.slf4j.**
-dontwarn java.lang.instrument.**
-dontwarn java.lang.management.**
-dontwarn javax.naming.**
-dontwarn org.codehaus.mojo.animal_sniffer.**

# WorkManager, Servicios Android y Receptores
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class * extends android.app.Service { *; }
-keep class * extends android.accessibilityservice.AccessibilityService { *; }
-keep class * extends android.content.BroadcastReceiver { *; }

# Security Crypto / Tink
-dontwarn com.google.crypto.tink.**
-dontwarn org.joda.time.**
