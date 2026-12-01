ALTER TABLE public.staged_health_data
  ADD COLUMN IF NOT EXISTS walking_heart_rate_average numeric,
  ADD COLUMN IF NOT EXISTS basal_body_temperature_f numeric,
  ADD COLUMN IF NOT EXISTS wrist_temperature_f numeric,
  ADD COLUMN IF NOT EXISTS time_in_daylight_minutes numeric,
  ADD COLUMN IF NOT EXISTS blood_glucose_mg_dl numeric,
  ADD COLUMN IF NOT EXISTS electrodermal_activity_us numeric,
  ADD COLUMN IF NOT EXISTS stair_ascent_speed_mps numeric,
  ADD COLUMN IF NOT EXISTS stair_descent_speed_mps numeric,
  ADD COLUMN IF NOT EXISTS six_minute_walk_distance_m numeric,
  ADD COLUMN IF NOT EXISTS headphone_audio_exposure_db numeric,
  ADD COLUMN IF NOT EXISTS mindful_session_minutes numeric,
  ADD COLUMN IF NOT EXISTS menstrual_flow integer,
  ADD COLUMN IF NOT EXISTS stand_hour_value integer,
  ADD COLUMN IF NOT EXISTS stand_time_minutes numeric,
  ADD COLUMN IF NOT EXISTS distance_walking_running_meters numeric,
  ADD COLUMN IF NOT EXISTS distance_cycling_meters numeric,
  ADD COLUMN IF NOT EXISTS flights_climbed numeric,
  ADD COLUMN IF NOT EXISTS exercise_time_minutes numeric,
  ADD COLUMN IF NOT EXISTS height_m numeric,
  ADD COLUMN IF NOT EXISTS weight_kg numeric,
  ADD COLUMN IF NOT EXISTS body_mass_index numeric,
  ADD COLUMN IF NOT EXISTS body_fat_percentage numeric,
  ADD COLUMN IF NOT EXISTS lean_body_mass_kg numeric,
  ADD COLUMN IF NOT EXISTS waist_circumference_m numeric,
  ADD COLUMN IF NOT EXISTS dietary_energy_kcal numeric,
  ADD COLUMN IF NOT EXISTS total_fat_g numeric,
  ADD COLUMN IF NOT EXISTS saturated_fat_g numeric,
  ADD COLUMN IF NOT EXISTS carbohydrates_g numeric,
  ADD COLUMN IF NOT EXISTS fiber_g numeric,
  ADD COLUMN IF NOT EXISTS sugar_g numeric,
  ADD COLUMN IF NOT EXISTS protein_g numeric,
  ADD COLUMN IF NOT EXISTS water_ml numeric,
  ADD COLUMN IF NOT EXISTS caffeine_mg numeric,
  ADD COLUMN IF NOT EXISTS workout_duration_seconds numeric,
  ADD COLUMN IF NOT EXISTS workout_energy_kcal numeric,
  ADD COLUMN IF NOT EXISTS workout_distance_meters numeric,
  ADD COLUMN IF NOT EXISTS workout_activity_type integer;

CREATE OR REPLACE FUNCTION public.catalog_and_stage_health_data()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = public
AS $function$
DECLARE
    dt  text := NEW.raw_data->>'dataType';
    v   numeric := CASE WHEN NULLIF(TRIM(NEW.raw_data->>'value'), '') ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$'
                        THEN NULLIF(TRIM(NEW.raw_data->>'value'), '')::numeric ELSE NULL END;
    meta jsonb := COALESCE(NEW.raw_data->'metadata', '{}'::jsonb);
BEGIN
    INSERT INTO public.staged_health_data (
        user_id, aca_hash_key, activity_type, payload, status, raw_data_id,
        steps_count, walking_speed_kmh, step_length_cm, walking_asymmetry_percentage,
        double_support_percentage, environmental_audio_exposure_db, heart_rate_variability_ms,
        respiratory_rate, uv_exposure_index, heart_rate, resting_heart_rate,
        blood_oxygen_percentage, walking_steadiness_percentage, active_energy_kcal,
        basal_energy_kcal, body_temperature_f, vo2_max, blood_pressure_systolic,
        blood_pressure_diastolic, sleep_analysis_value,
        walking_heart_rate_average, basal_body_temperature_f, wrist_temperature_f, time_in_daylight_minutes,
        blood_glucose_mg_dl, electrodermal_activity_us, stair_ascent_speed_mps, stair_descent_speed_mps,
        six_minute_walk_distance_m, headphone_audio_exposure_db, mindful_session_minutes, menstrual_flow,
        stand_hour_value, stand_time_minutes, distance_walking_running_meters, distance_cycling_meters,
        flights_climbed, exercise_time_minutes, height_m, weight_kg, body_mass_index, body_fat_percentage,
        lean_body_mass_kg, waist_circumference_m, dietary_energy_kcal, total_fat_g, saturated_fat_g,
        carbohydrates_g, fiber_g, sugar_g, protein_g, water_ml, caffeine_mg,
        workout_duration_seconds, workout_energy_kcal, workout_distance_meters, workout_activity_type
    ) VALUES (
        NEW.user_id, NEW.aca_hash_key, dt, NEW.raw_data, 'staged', NEW.id,
        -- Legacy 20 mappings (unchanged)
        CASE WHEN dt = 'steps' THEN (NEW.raw_data->>'value')::integer ELSE NULL END,
        CASE WHEN dt = 'walkingSpeed' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'stepLength' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'walkingAsymmetry' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'doubleSupport' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'noiseLevel' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt IN ('hrv', 'heartRateVariability') THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'respiratoryRate' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'uvExposure' THEN (NEW.raw_data->>'value')::double precision ELSE NULL END,
        CASE WHEN dt = 'heartRate' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'restingHR' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'bloodOxygen' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'steadiness' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'calories' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'basalEnergy' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'bodyTemp' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'vo2max' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'bpSystolic' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'bpDiastolic' THEN (NEW.raw_data->>'value')::numeric ELSE NULL END,
        CASE WHEN dt = 'sleep' THEN (NEW.raw_data->>'value')::integer ELSE NULL END,
        -- Full-spectrum expansion (safe casts)
        CASE WHEN dt = 'walkingHeartRateAverage' THEN v END,
        CASE WHEN dt = 'basalBodyTemperature' THEN v END,
        CASE WHEN dt = 'wristTemp' THEN v END,
        CASE WHEN dt = 'timeInDaylight' THEN v END,
        CASE WHEN dt = 'bloodGlucose' THEN v END,
        CASE WHEN dt = 'electrodermalActivity' THEN v END,
        CASE WHEN dt = 'stairAscentSpeed' THEN v END,
        CASE WHEN dt = 'stairDescentSpeed' THEN v END,
        CASE WHEN dt = 'sixMinuteWalkDistance' THEN v END,
        CASE WHEN dt = 'headphoneAudioExposure' THEN v END,
        CASE WHEN dt = 'mindfulSession' THEN
             CASE WHEN NULLIF(TRIM(meta->>'durationMinutes'), '') ~ '^-?[0-9]+(\.[0-9]+)?$'
                  THEN NULLIF(TRIM(meta->>'durationMinutes'), '')::numeric END END,
        CASE WHEN dt = 'menstrualFlow' THEN trunc(v)::integer END,
        CASE WHEN dt = 'standHour' THEN trunc(v)::integer END,
        CASE WHEN dt = 'standTime' THEN v END,
        CASE WHEN dt = 'distanceWalkingRunning' THEN v END,
        CASE WHEN dt = 'distanceCycling' THEN v END,
        CASE WHEN dt = 'flightsClimbed' THEN v END,
        CASE WHEN dt = 'exerciseTime' THEN v END,
        CASE WHEN dt = 'height' THEN v END,
        CASE WHEN dt = 'weight' THEN v END,
        CASE WHEN dt = 'bodyMassIndex' THEN v END,
        CASE WHEN dt = 'bodyFatPercentage' THEN v END,
        CASE WHEN dt = 'leanBodyMass' THEN v END,
        CASE WHEN dt = 'waistCircumference' THEN v END,
        CASE WHEN dt = 'dietaryEnergyConsumed' THEN v END,
        CASE WHEN dt = 'totalFat' THEN v END,
        CASE WHEN dt = 'saturatedFat' THEN v END,
        CASE WHEN dt = 'carbohydrates' THEN v END,
        CASE WHEN dt = 'fiber' THEN v END,
        CASE WHEN dt = 'sugar' THEN v END,
        CASE WHEN dt = 'protein' THEN v END,
        CASE WHEN dt = 'water' THEN v END,
        CASE WHEN dt = 'caffeine' THEN v END,
        CASE WHEN dt IN ('workouts', 'workout') THEN v END,
        CASE WHEN dt IN ('workouts', 'workout')
              AND NULLIF(TRIM(meta->>'totalEnergyBurnedKcal'), '') ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$'
             THEN NULLIF(TRIM(meta->>'totalEnergyBurnedKcal'), '')::numeric END,
        CASE WHEN dt IN ('workouts', 'workout')
              AND NULLIF(TRIM(meta->>'totalDistanceMeters'), '') ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$'
             THEN NULLIF(TRIM(meta->>'totalDistanceMeters'), '')::numeric END,
        CASE WHEN dt IN ('workouts', 'workout')
              AND NULLIF(TRIM(meta->>'workoutActivityType'), '') ~ '^[0-9]+$'
             THEN NULLIF(TRIM(meta->>'workoutActivityType'), '')::integer END
    );

    DELETE FROM public.synapse_controller WHERE id = NEW.id;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE VIEW public.staged_health_data_public WITH (security_invoker = true) AS
SELECT id, public.mask_owner(entity_id::text) AS masked_entity, aca_hash_key, activity_type,
       CASE WHEN activity_type = 'menstrualFlow' THEN NULL ELSE payload END AS payload,
       data_quality_score, synapse_weight_coefficient, processed_at, created_at, raw_data_id,
       public.mask_owner(platform_guid::text) AS masked_platform_guid, reward_calculated,
       public.mask_owner(pseudo_user_id) AS masked_pseudo, reward_amount, effort_score, faculty,
       status, is_settled, settled_at, public.mask_owner(user_id::text) AS masked_owner,
       public.mask_owner(sovereign_uuid::text) AS masked_sovereign,
       steps_count, heart_rate_variability_ms, duration_seconds,
       environmental_audio_exposure_db, walking_asymmetry_percentage, double_support_percentage,
       respiratory_rate, step_length_cm, walking_speed_kmh, uv_exposure_index, heart_rate,
       resting_heart_rate, blood_oxygen_percentage, walking_steadiness_percentage, active_energy_kcal,
       basal_energy_kcal, body_temperature_f, vo2_max, blood_pressure_systolic, blood_pressure_diastolic,
       sleep_analysis_value,
       walking_heart_rate_average, basal_body_temperature_f, wrist_temperature_f, time_in_daylight_minutes,
       blood_glucose_mg_dl, electrodermal_activity_us, stair_ascent_speed_mps, stair_descent_speed_mps,
       six_minute_walk_distance_m, headphone_audio_exposure_db, mindful_session_minutes,
       stand_hour_value, stand_time_minutes, distance_walking_running_meters, distance_cycling_meters,
       flights_climbed, exercise_time_minutes, height_m, weight_kg, body_mass_index, body_fat_percentage,
       lean_body_mass_kg, waist_circumference_m, dietary_energy_kcal, total_fat_g, saturated_fat_g,
       carbohydrates_g, fiber_g, sugar_g, protein_g, water_ml, caffeine_mg,
       workout_duration_seconds, workout_energy_kcal, workout_distance_meters, workout_activity_type
FROM public.staged_health_data;