<script setup>
import SiteData from '../../components/SiteData.vue';
import StaticSite from '../../components/StaticSite.vue';
import { can } from '../../lib/api.js';
import { SITE_DATA_PERMISSIONS } from '../../lib/siteData.js';
</script>

<template>
  <div class="form form--page">
    <SiteData v-if="SITE_DATA_PERMISSIONS.every(can)" />
    <StaticSite />
  </div>
</template>
