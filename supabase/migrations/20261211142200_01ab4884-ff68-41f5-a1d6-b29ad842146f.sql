CREATE OR REPLACE FUNCTION public.health_data_quality_score(p_payload jsonb)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
    meta    jsonb := CASE WHEN jsonb_typeof(p_payload->'metadata') = 'object' THEN p_payload->'metadata' ELSE '{}'::jsonb END;
    dt      text  := COALESCE(p_payload->>'dataType', '');
    device  text  := lower(COALESCE(meta->>'src_device', ''));
    model   text  := lower(COALESCE(meta->>'src_model', ''));
    product text  := lower(COALESCE(meta->>'src_product_type', ''));
    bundle  text  := lower(COALESCE(meta->>'src_source_bundle', p_payload->>'sourceBundle', ''));
    entered text  := lower(COALESCE(meta->>'HKWasUserEntered', ''));
    hw      text  := device || ' ' || model || ' ' || product;
    is_wearable boolean;
    is_peripheral boolean;
    is_phone boolean;
    is_first_party boolean;
BEGIN
    -- Manual entries: lowest tier, whatever the device.
    IF entered IN ('1', 'true', 'yes') THEN
        RETURN 0.45;
    END IF;

    is_wearable := hw ~ '(watch|wearable|fitness band|smart band|\mband\M|\mring\M|oura|whoop|garmin|fitbit|polar|chest strap)';
    is_peripheral := dt = 'headphoneAudioExposure'
        OR hw ~ '(earbud|airpod|headphone|headset|\mbuds\M|beats|bose|soundlink)';
    is_phone := hw ~ '(iphone|ipad|ipod|android|pixel|galaxy s|galaxy a|galaxy z|\mphone\M|sm-)';
    is_first_party := bundle = '' OR bundle LIKE 'com.apple.%';

    IF is_wearable THEN
        RETURN CASE
            -- Clinical-grade continuous sensors
            WHEN dt IN ('hrv', 'heartRateVariability', 'bloodOxygen', 'respiratoryRate', 'wristTemp', 'electrodermalActivity') THEN 1.00
            -- Other continuous biometrics
            WHEN dt IN ('heartRate', 'restingHR', 'walkingHeartRateAverage', 'sleep', 'vo2max', 'bodyTemp',
                        'basalBodyTemperature', 'bpSystolic', 'bpDiastolic', 'bloodGlucose') THEN 0.95
            -- Body-worn movement
            WHEN dt IN ('steps', 'distanceWalkingRunning', 'distanceCycling', 'flightsClimbed', 'exerciseTime',
                        'standHour', 'standTime', 'workouts', 'workout', 'walkingSpeed', 'stepLength',
                        'walkingAsymmetry', 'doubleSupport', 'steadiness', 'stairAscentSpeed',
                        'stairDescentSpeed', 'sixMinuteWalkDistance') THEN 0.90
            -- Estimated energy and everything else measured on the wrist
            ELSE 0.85
        END;
    END IF;

    IF is_peripheral THEN
        RETURN 0.60;
    END IF;

    IF is_phone AND is_first_party THEN
        RETURN CASE
            WHEN dt IN ('steps', 'distanceWalkingRunning', 'distanceCycling', 'flightsClimbed') THEN 0.70
            -- A phone has no sensor for these, so they are indirect
            WHEN dt IN ('heartRate', 'restingHR', 'walkingHeartRateAverage', 'hrv', 'heartRateVariability',
                        'bloodOxygen', 'respiratoryRate', 'sleep', 'vo2max', 'bodyTemp', 'wristTemp',
                        'basalBodyTemperature', 'bpSystolic', 'bpDiastolic', 'bloodGlucose',
                        'electrodermalActivity') THEN 0.60
            -- Self-reported categories
            WHEN dt IN ('height', 'weight', 'bodyMassIndex', 'bodyFatPercentage', 'leanBodyMass', 'waistCircumference',
                        'dietaryEnergyConsumed', 'totalFat', 'saturatedFat', 'carbohydrates', 'fiber', 'sugar',
                        'protein', 'water', 'caffeine', 'mindfulSession', 'menstrualFlow') THEN 0.45
            -- Gait and energy estimates from pocket motion
            ELSE 0.65
        END;
    END IF;

    -- Third-party app relays and records with no device information.
    RETURN 0.50;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_health_data_quality_score()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
    NEW.data_quality_score := public.health_data_quality_score(NEW.payload);
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS tr_score_staged_health_quality ON public.staged_health_data;
CREATE TRIGGER tr_score_staged_health_quality
BEFORE INSERT OR UPDATE OF payload ON public.staged_health_data
FOR EACH ROW EXECUTE FUNCTION public.set_health_data_quality_score();

ALTER TABLE public.staged_health_data ALTER COLUMN data_quality_score SET DEFAULT 0.5;