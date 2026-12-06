---
id: weather-provider
title: Your own weather provider
summary: Use weather data your organisation licenses (Meteomatics, Visual Crossing, Open-Meteo under your own licence, any JSON API) for your assets first.
area: weather
industries: all
edition: professional
keywords: weather provider, licence, Meteomatics, Visual Crossing, Open-Meteo, API key, national weather service, JSON, attribution, credit
order: 70
---
## What this is for
If your organisation licenses weather data, for example from a provider with stations near your {{sites}}, deepdive can use it for your {{assets}} before the installation's sources. What it doesn't give (air quality, the sea…) still comes from the installation's sources. Only your organisation's {{assets}} show it.

## Where to find it
Admin › Organisation › **Environmental data** › **Your own weather provider**.

## What you can do here
- {needs: settings} **Add your provider:** **Add your provider** › choose the **Provider**:
  - **Open-Meteo (your own subscription or server):** your key, or **Your own server**'s address;
  - **Meteomatics:** username and password;
  - **Visual Crossing:** key;
  - **Another provider (any JSON API):** its **Address** with `{lat}`, `{lon}`, `{start}`, `{end}` (and `{key}`), how the **Key sent** (in the address, a header, a bearer token, username and password), whether **Its answer has** a list of hours or one list per measurement, and where each measurement is, with a factor to the unit here (**A measurement** adds one).
- {needs: settings} **Choose the history:** **History to fetch**: none (from now on), 30 days, a year or two years. History usually counts against your provider's quota.
- {needs: settings} **Credit it:** **Credit shown**, as your licence asks.
- {needs: settings} **Confirm the licence:** tick the statement that your organisation holds a licence allowing the data to be fetched, stored and shown here. **Save** stays off until it is ticked; who confirmed it and when are recorded.
- {needs: settings} **Test it:** **Test** fetches yesterday at your first placed {{asset}} and says which measurements came.
- {needs: settings} **Fetch now**, **Switch off** / **Switch on**, **Change**, or **Remove, with its data**.

## The first time
The card says you have no provider and shows **Add your provider**. Nothing changes for your {{assets}} until you save one.

## Good to know
- **Your key** is sealed and never shown again: only its last characters.
- **Kept apart:** your provider's data is shown only on your organisation's {{assets}}; another organisation's {{asset}} in the same weather cell doesn't see it.
- **Order:** for your {{assets}}, hour by hour and measurement by measurement: their own weather sensors, your provider, the installation's provider, then Open-Meteo. Each value says which it came from, and the charts mark your provider's.
- **When it fails:** it is tried again an hour later, the card shows the error, and your {{assets}} keep the installation's data meanwhile.
- **Switched off**, its data stays but isn't shown; **removed**, its data is deleted with it.
- The address must be https and on the internet (not on the installation's own network).
- The forecast windows on the inspection form still use the installation's source.
- On Community the card says licensed providers come with Professional and Enterprise.

## Related
- [An asset's conditions](help:asset-conditions)
