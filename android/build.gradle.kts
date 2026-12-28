import java.util.Properties

// Override AGP's bundled Kotlin plugin, which calls Gradle's deprecated setVisible API.
buildscript {
    dependencies {
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
    }
}

plugins {
    id("com.android.application") version "9.5.3"
}

val studio = Properties().apply { file("studio.properties").inputStream().use(::load) }
fun setting(key: String): String = studio.getProperty(key) ?: error("Missing $key")

val bundleSite = tasks.register<Sync>("bundleSite") {
    val site = file("../" + setting("site"))
    inputs.file(site.resolve("index.html"))
    doFirst { check(site.resolve("index.html").isFile) { "Build the browser app first with npm run build" } }
    from(site) { exclude("_headers", "_routes.json", "sw.js", "**/*.map") }
    into(layout.buildDirectory.dir("bundled/site"))
}

android {
    namespace = "studio.editor"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    defaultConfig {
        applicationId = setting("package")
        minSdk = 28
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        manifestPlaceholders["title"] = setting("title")
        buildConfigField("String", "HOME", "\"" + setting("home") + "\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("String", "REWARD", "\"ca-app-pub-3940256099942544/5224354917\"")
            manifestPlaceholders["adsId"] = "ca-app-pub-3940256099942544~3347511713"
            buildConfigField("String", "ADS_ID", "\"${manifestPlaceholders.getValue("adsId")}\"")
            buildConfigField("String", "BANNER", "\"ca-app-pub-3940256099942544/9214589741\"")
        }
        release {
            isMinifyEnabled = true
            buildConfigField("String", "REWARD", "\"" + setting("reward") + "\"")
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            manifestPlaceholders["adsId"] = setting("adsId")
            buildConfigField("String", "ADS_ID", "\"${manifestPlaceholders.getValue("adsId")}\"")
            buildConfigField("String", "BANNER", "\"" + setting("banner") + "\"")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets.getByName("main").assets.directories.add("build/bundled")
    androidResources {
        // AAPT normally omits directories beginning with an underscore, including _next.
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
    }
}
tasks.named("preBuild") { dependsOn(bundleSite) }

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.11.1")
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("com.google.android.material:material:1.14.0")
    implementation("com.google.android.libraries.ads.mobile.sdk:ads-mobile-sdk:1.7.0")
    implementation("com.google.android.ump:user-messaging-platform:4.0.0")
}
