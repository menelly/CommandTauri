/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Lumen (Gemini)
 *
 * AppointmentReminderSync — invisible lifecycle component mirroring
 * MedicationReminderSync:
 *   1. Waits until provider records finish loading (never cancels alarms on an
 *      initial empty state).
 *   2. Reconciles appointment reminders whenever plans change, when
 *      `chaos-appointments-changed` fires from another screen, or when
 *      `chaos-notif-settings-changed` fires from NotificationsModal.
 */
"use client"

import { useEffect, useRef } from 'react'
import { useProviderRecords } from '@/lib/hooks/use-provider-records'
import {
  APPOINTMENTS_CHANGED_EVENT,
  syncAppointmentReminders,
} from '@/lib/services/appointment-reminder-scheduler'

export default function AppointmentReminderSync() {
  const { plans, loaded, reload } = useProviderRecords()
  const plansRef = useRef(plans)
  plansRef.current = plans
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded

  // (1) Re-arm whenever loaded plans change.
  useEffect(() => {
    if (!loaded) return
    void syncAppointmentReminders(plans).then(n => {
      if (n > 0) console.log(`📅 Appointment reminders: armed ${n} alarm(s)`)
    })
  }, [plans, loaded])

  // (2) Re-arm when notification settings toggle (master / appointment alerts / discreet).
  useEffect(() => {
    const onSettings = () => {
      if (loadedRef.current) void syncAppointmentReminders(plansRef.current)
    }
    const onAppointmentsChanged = () => {
      void reload()
    }
    window.addEventListener('chaos-notif-settings-changed', onSettings)
    window.addEventListener(APPOINTMENTS_CHANGED_EVENT, onAppointmentsChanged)
    return () => {
      window.removeEventListener('chaos-notif-settings-changed', onSettings)
      window.removeEventListener(APPOINTMENTS_CHANGED_EVENT, onAppointmentsChanged)
    }
  }, [reload])

  return null
}
