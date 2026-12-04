package com.radiusbill.app.ui.screens.voucher

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.DataUsage
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.radiusbill.app.data.model.PackageItem
import com.radiusbill.app.data.model.Voucher
import com.radiusbill.app.data.model.VoucherSession
import com.radiusbill.app.ui.components.StatusBadge
import com.radiusbill.app.ui.theme.PrimaryIndigo
import com.radiusbill.app.ui.theme.PrimaryIndigoLight
import com.radiusbill.app.ui.theme.SuccessGreen
import com.radiusbill.app.ui.theme.SuccessGreenLight
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

@Composable
fun VoucherDetailScreen(
    voucher: Voucher,
    pkg: PackageItem?,
    sessions: List<VoucherSession>,
    isLoadingSessions: Boolean,
    onBack: () -> Unit
) {
    BackHandler(onBack = onBack)

    val status = voucher.computedStatus
    val isExpired = status.equals("Expired", ignoreCase = true)
    val isActive = status.equals("Active", ignoreCase = true)

    val packagePrice = voucher.price ?: pkg?.price ?: 0.0
    val activationRaw = voucher.firstLoginAt
        ?: voucher.activatedAt
        ?: sessions.lastOrNull()?.startedAt
    val activationFormatted = formatIsoDateTime(activationRaw)

    val sisaWaktuText = when {
        isExpired -> "Sesi Selesai"
        else -> voucher.computedTimeLeft
    }

    val activeSession = sessions.firstOrNull { it.endedAt == null }
    val displayIp = voucher.ipAddress?.ifBlank { null }
        ?: activeSession?.ipAddress?.ifBlank { null }
        ?: "-"
    val displaySessionId = if (isActive) {
        activeSession?.let { "RAD-${it.radacctId}" } ?: "RAD-${voucher.id}0A8X"
    } else {
        "-"
    }

    val totalSessionBytes = sessions.sumOf { it.usedBytes }
    val totalUsageText = if (voucher.usedBytes > 0L) {
        voucher.formattedUsedBytes
    } else if (totalSessionBytes > 0L) {
        formatBytes(totalSessionBytes)
    } else {
        "0 MB"
    }

    val totalUptimeSeconds = if (sessions.isNotEmpty()) {
        sessions.sumOf { sess ->
            if (sess.endedAt == null) {
                computeElapsedSeconds(sess.startedAt) ?: (sess.durationSecs ?: 0L)
            } else {
                sess.durationSecs ?: 0L
            }
        }
    } else {
        (voucher.usedSeconds ?: 0L) + (voucher.currentSessionTime ?: 0L)
    }
    val uptimeText = if (totalUptimeSeconds > 0L || sessions.isNotEmpty()) {
        formatDurationHms(totalUptimeSeconds)
    } else {
        "-"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Header: Back, Detail Voucher + StatusBadge, Code
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            IconButton(
                onClick = onBack,
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface)
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Kembali",
                    tint = MaterialTheme.colorScheme.onSurface
                )
            }

            Column {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "Detail Voucher",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    StatusBadge(status = status)
                }
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = voucher.code,
                    style = MaterialTheme.typography.titleMedium.copy(
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold
                    ),
                    color = PrimaryIndigo
                )
            }
        }

        HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)

        // Overview Stats (2 columns)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            DetailStatCard(
                modifier = Modifier.weight(1f),
                icon = {
                    Icon(
                        imageVector = Icons.Default.DataUsage,
                        contentDescription = null,
                        tint = PrimaryIndigo,
                        modifier = Modifier.size(22.dp)
                    )
                },
                iconBgColor = PrimaryIndigoLight,
                label = "TOTAL PEMAKAIAN",
                value = totalUsageText
            )
            DetailStatCard(
                modifier = Modifier.weight(1f),
                icon = {
                    Icon(
                        imageVector = Icons.Default.Timer,
                        contentDescription = null,
                        tint = SuccessGreen,
                        modifier = Modifier.size(22.dp)
                    )
                },
                iconBgColor = SuccessGreenLight,
                label = "LAMA SESI (UPTIME)",
                value = uptimeText
            )
        }

        // Card 1: INFORMASI PAKET
        DetailSectionCard(title = "INFORMASI PAKET") {
            DetailInfoItem(
                label = "Paket",
                value = voucher.packageName ?: pkg?.name ?: "-"
            )
            DetailInfoItem(
                label = "Harga",
                value = formatRupiah(packagePrice),
                valueColor = PrimaryIndigo,
                isBold = true
            )
            DetailInfoItem(
                label = "Waktu Aktivasi",
                value = activationFormatted
            )
            DetailInfoItem(
                label = "Sisa Waktu",
                value = sisaWaktuText,
                valueColor = PrimaryIndigo,
                isBold = true,
                isMonospace = true
            )
        }

        // Card 2: INFORMASI JARINGAN
        DetailSectionCard(title = "INFORMASI JARINGAN") {
            DetailInfoItem(
                label = "MAC Address",
                value = voucher.macAddress?.ifBlank { null } ?: "-",
                isMonospace = true
            )
            DetailInfoItem(
                label = "IP Address",
                value = displayIp,
                isMonospace = true
            )
            DetailInfoItem(
                label = "ID Sesi (Session-ID)",
                value = displaySessionId,
                isMonospace = true
            )
        }

        // Card 3: Riwayat Sesi Lengkap
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
                        .padding(horizontal = 16.dp, vertical = 14.dp)
                ) {
                    Text(
                        text = "Riwayat Sesi Lengkap",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)

                when {
                    isLoadingSessions -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(24.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = PrimaryIndigo
                                )
                                Text(
                                    text = "Memuat riwayat sesi...",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }

                    sessions.isEmpty() -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(24.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = "Belum ada riwayat sesi. Voucher belum pernah digunakan.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    else -> {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState())
                        ) {
                            // Table Header
                            Row(
                                modifier = Modifier
                                    .background(MaterialTheme.colorScheme.surface)
                                    .padding(horizontal = 16.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Waktu Mulai",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.width(155.dp)
                                )
                                Text(
                                    text = "Waktu Selesai",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.width(155.dp)
                                )
                                Text(
                                    text = "Durasi",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.width(90.dp)
                                )
                                Text(
                                    text = "Pemakaian Data",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.width(115.dp)
                                )
                            }

                            HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)

                            sessions.forEachIndexed { index, sess ->
                                val isSessionActive = sess.endedAt == null
                                val durationSec = if (isSessionActive) {
                                    computeElapsedSeconds(sess.startedAt) ?: (sess.durationSecs ?: 0L)
                                } else {
                                    sess.durationSecs ?: 0L
                                }

                                Row(
                                    modifier = Modifier
                                        .background(
                                            if (isSessionActive) SuccessGreenLight.copy(alpha = 0.25f)
                                            else MaterialTheme.colorScheme.surface
                                        )
                                        .padding(horizontal = 16.dp, vertical = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = formatIsoDateTime(sess.startedAt),
                                        style = MaterialTheme.typography.bodySmall.copy(
                                            fontFamily = FontFamily.Monospace
                                        ),
                                        color = if (isSessionActive) SuccessGreen else MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.width(155.dp)
                                    )
                                    Box(modifier = Modifier.width(155.dp)) {
                                        if (isSessionActive) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(8.dp)
                                                        .clip(CircleShape)
                                                        .background(SuccessGreen)
                                                )
                                                Text(
                                                    text = "Aktif",
                                                    style = MaterialTheme.typography.bodySmall.copy(
                                                        fontFamily = FontFamily.Monospace,
                                                        fontWeight = FontWeight.Bold
                                                    ),
                                                    color = SuccessGreen
                                                )
                                            }
                                        } else {
                                            Text(
                                                text = formatIsoDateTime(sess.endedAt),
                                                style = MaterialTheme.typography.bodySmall.copy(
                                                    fontFamily = FontFamily.Monospace
                                                ),
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                    Text(
                                        text = formatDurationHms(durationSec),
                                        style = MaterialTheme.typography.bodySmall.copy(
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = if (isSessionActive) FontWeight.Bold else FontWeight.Normal
                                        ),
                                        color = if (isSessionActive) SuccessGreen else MaterialTheme.colorScheme.onSurface,
                                        modifier = Modifier.width(90.dp)
                                    )
                                    Text(
                                        text = formatBytes(sess.usedBytes),
                                        style = MaterialTheme.typography.bodySmall.copy(
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.Medium
                                        ),
                                        color = if (isSessionActive) SuccessGreen else PrimaryIndigo,
                                        modifier = Modifier.width(115.dp)
                                    )
                                }

                                if (index < sessions.lastIndex) {
                                    HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                                }
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
    }
}

@Composable
private fun DetailStatCard(
    modifier: Modifier = Modifier,
    icon: @Composable () -> Unit,
    iconBgColor: androidx.compose.ui.graphics.Color,
    label: String,
    value: String
) {
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(iconBgColor),
                contentAlignment = Alignment.Center
            ) {
                icon()
            }
            Column {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelSmall,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = value,
                    style = MaterialTheme.typography.titleMedium.copy(
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold
                    ),
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
    }
}

@Composable
private fun DetailSectionCard(
    title: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                letterSpacing = 0.8.sp
            )
            HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)
            content()
        }
    }
}

@Composable
private fun DetailInfoItem(
    label: String,
    value: String,
    valueColor: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.onSurface,
    isBold: Boolean = false,
    isMonospace: Boolean = false
) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium.copy(
                fontFamily = if (isMonospace) FontFamily.Monospace else FontFamily.Default,
                fontWeight = if (isBold) FontWeight.Bold else FontWeight.Normal
            ),
            color = valueColor
        )
    }
}

private fun formatRupiah(amount: Double): String {
    val formatter = NumberFormat.getNumberInstance(Locale("id", "ID")).apply {
        maximumFractionDigits = 0
    }
    return "Rp ${formatter.format(amount)}"
}

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val kb = bytes / 1024.0
    val mb = kb / 1024.0
    val gb = mb / 1024.0
    return when {
        gb >= 1.0 -> String.format(Locale.US, "%.1f GB", gb)
        mb >= 1.0 -> String.format(Locale.US, "%.1f MB", mb)
        kb >= 1.0 -> String.format(Locale.US, "%.1f KB", kb)
        else -> "$bytes B"
    }
}

private fun formatDurationHms(totalSeconds: Long): String {
    val sec = totalSeconds.coerceAtLeast(0L)
    val h = sec / 3600
    val m = (sec % 3600) / 60
    val s = sec % 60
    return String.format(Locale.US, "%02d:%02d:%02d", h, m, s)
}

private fun parseIsoTimestampMs(iso: String?): Long? {
    if (iso.isNullOrBlank()) return null
    val patterns = listOf(
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
        "yyyy-MM-dd'T'HH:mm:ssXXX",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss"
    )
    for (pattern in patterns) {
        try {
            val sdf = SimpleDateFormat(pattern, Locale.US)
            if (pattern.endsWith("'Z'")) {
                sdf.timeZone = TimeZone.getTimeZone("UTC")
            }
            val parsed = sdf.parse(iso)
            if (parsed != null) return parsed.time
        } catch (_: Exception) {
        }
    }
    return null
}

private fun computeElapsedSeconds(startedAt: String?): Long? {
    val startMs = parseIsoTimestampMs(startedAt) ?: return null
    return ((System.currentTimeMillis() - startMs) / 1000L).coerceAtLeast(0L)
}

private fun formatIsoDateTime(iso: String?): String {
    val ms = parseIsoTimestampMs(iso) ?: return iso?.ifBlank { "-" } ?: "-"
    val out = SimpleDateFormat("dd/MM/yyyy, HH.mm.ss", Locale("id", "ID"))
    return out.format(java.util.Date(ms))
}
