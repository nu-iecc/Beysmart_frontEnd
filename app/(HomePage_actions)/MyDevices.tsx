import LockCard from '@/components/LockCard';
import PageHeader from '@/components/PageHeader';
import PendingInviteLock from '@/components/PendingInviteLock';
import { deviceAccessPending, deviceRole, getAccessibleDevices, getAllPages } from '@/services/locks';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, TextInput, TouchableOpacity, View } from 'react-native';
import ProfilePage from '../(profile actions)/Profile';
import { getMediaUrl } from '../../constants/api';
import { colors } from '../../design-system/colors/colors';
import { Lock } from '../../design-system/icons';
import { PlusIcon } from '../../design-system/icons/filled';
import { Spacing } from '../../design-system/Layout/spacing';
import { BottomNavigation } from '../../design-system/Navigation/BottomNavigation';
import { MyDevicesConstants } from '../../design-system/Profile actions/Constants';
import { Typography } from '../../design-system/typography/typography';
import { scale, scaleFont } from '../../utils/responsive';

// Types
interface Device {
  role?: string | null;
  access_role?: string | null;
  access_state?: string | null;
  is_owner?: boolean;
  id: number | string;
  name: string;
  device_type: string;
  room?: number | string;
  room_name?: string;
  home?: number | string;
  home_name?: string;
  tb_device_id?: string;
  status?: string;
  is_online?: boolean;
  battery_level?: number;
  created_at: string;
  updated_at: string;
}

interface UserData {
  first_name?: string;
  profile_picture?: string;
}

type FilterType = 'all' | 'online' | 'offline';

const MyDevices: React.FC = () => {
  const [devices, setDevices] = useState<Device[]>([]);
  const [user, setUser] = useState<UserData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [deviceError, setDeviceError] = useState(false);
  const [homesError, setHomesError] = useState(false);
  const [roomsError, setRoomsError] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [homes, setHomes] = useState<Record<string, string>>({});
  const [rooms, setRooms] = useState<Record<string, string>>({});
  const [showProfile, setShowProfile] = useState(false);
  const [userEmail, setUserEmail] = useState('');

  // Load user data
  useEffect(() => {
    const loadUserData = async () => {
      try {
        const userDataString = await AsyncStorage.getItem('userData');
        if (userDataString) {
          const userData = JSON.parse(userDataString);
          setUser({
            first_name: userData.first_name || undefined,
            profile_picture: getMediaUrl(userData.profile_picture)
          });
          setUserEmail(userData.email || '');
        }
      } catch (error) {
        console.error('Error loading user data:', error);
      }
    };
    loadUserData();
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setRefreshKey(value => value + 1);
  }, []);

  useFocusEffect(useCallback(() => {
    setRefreshKey(value => value + 1);
  }, []));

  // Metadata is optional; the device list must load even when a guest cannot read it.
  useEffect(() => {
    let active = true;
    const devicesRequest = getAccessibleDevices<Device>().then(data => {
      if (active) { setDevices(data); setDeviceError(false); }
    }).catch(error => {
      console.error('Error loading devices:', error);
      if (active) setDeviceError(true);
    }).finally(() => {
      if (active) setIsLoading(false);
    });
    const loadNames = (endpoint: string, setNames: (names: Record<string, string>) => void, setError: (error: boolean) => void) => {
      return getAllPages<{ id: number | string; name: string }>(endpoint, true).then(data => {
        if (active) {
          setNames(Object.fromEntries(data.map(item => [String(item.id), item.name])));
          setError(false);
        }
      }).catch(error => {
        console.warn(`Error loading ${endpoint}:`, error);
        if (active) setError(true);
      });
    };
    const homesRequest = loadNames('home/homes/', setHomes, setHomesError);
    const roomsRequest = loadNames('home/rooms/', setRooms, setRoomsError);
    void Promise.allSettled([devicesRequest, homesRequest, roomsRequest]).then(() => {
      if (active) setRefreshing(false);
    });
    return () => { active = false; };
  }, [refreshKey]);

  // Filter and search logic (consistent order: search first, then filter)
  const getFilteredDevices = () => {
    let filtered = [...devices];

    // Step 1: Apply search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(device => {
        const homeName = device.home_name || (device.home != null ? homes[device.home] : '') || '';
        const roomName = device.room_name || (device.room != null ? rooms[device.room] : '') || '';
        return (
          device.name.toLowerCase().includes(query) ||
          homeName.toLowerCase().includes(query) ||
          roomName.toLowerCase().includes(query)
        );
      });
    }

    // Step 2: Apply status filter
    if (activeFilter === 'online') {
      filtered = filtered.filter(device => device.is_online === true);
    } else if (activeFilter === 'offline') {
      filtered = filtered.filter(device => device.is_online !== true);
    }

    return filtered.filter(device => !deviceAccessPending(device));
  };

  const filteredDevices = getFilteredDevices();
  const pendingInvites = devices.filter(device => {
    if (!deviceAccessPending(device)) return false;
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    const homeName = device.home_name || (device.home != null ? homes[device.home] : '') || '';
    const roomName = device.room_name || (device.room != null ? rooms[device.room] : '') || '';
    return device.name.toLowerCase().includes(query) || homeName.toLowerCase().includes(query) || roomName.toLowerCase().includes(query);
  });

  // Handle back navigation
  const handleBack = () => {
    router.back();
  };

  // Handle control button press for smart locks
  const handleControl = (device: Device) => {
    const homeName = device.home_name || (device.home != null ? homes[device.home] : '') || 'Home';
    router.push({
      pathname: '/(Lock/Unlock)/LockControlScreen',
      params: {
        deviceId: device.id.toString(),
        role: deviceRole(device),
        deviceName: device.name,
        homeName: homeName,
      },
    } as never);
  };

  // Handle add new device
  const handleAddNewDevice = () => {
    router.push('/(devices)/AddDevice2' as never);
  };

  // Get status badge for device
  const getStatusBadge = (device: Device) => {
    const isOnline = device.is_online === true;

    return {
      text: isOnline ? MyDevicesConstants.online : MyDevicesConstants.offline,
      color: isOnline ? colors.success : colors.error,
      backgroundColor: isOnline ? colors.successLight : colors.lightPink
    };
  };

  // Render device card - IMPROVED LAYOUT with text ellipsis
  const deviceLocation = (device: Device) => device.room_name || (device.room != null ? rooms[device.room] : '') || device.home_name || (device.home != null ? homes[device.home] : '') || 'Room';
  const acceptInvite = (device: Device) => {
    setDevices(list => list.map(item => String(item.id) === String(device.id) ? { ...item, role: 'guest', access_state: 'active' } : item));
    handleControl({ ...device, role: 'guest', access_state: 'active' });
  };
  const renderDeviceCard = (device: Device) => {
    return (<View key={device.id} style={{ marginBottom: 12 }}><LockCard name={device.name} location={deviceLocation(device)} role={deviceRole(device)} connectionLabel={getStatusBadge(device).text} onPress={() => handleControl(device)} /></View>);
  };
  const renderPendingInvite = (device: Device) => (
    <View key={device.id} style={{ marginBottom: 12 }}>
      <PendingInviteLock deviceId={String(device.id)} name={device.name} location={deviceLocation(device)} onAccepted={() => acceptInvite(device)} onUnavailable={() => setDevices(list => list.filter(item => String(item.id) !== String(device.id)))} />
    </View>
  );

  // Render filter button
  const renderFilterButton = (filter: FilterType, label: string) => {
    const isActive = activeFilter === filter;
    return (
      <TouchableOpacity
        key={filter}
        style={[
          styles.filterButton,
          isActive && styles.filterButtonActive
        ]}
        onPress={() => setActiveFilter(filter)}
        accessibilityLabel={`Filter by ${label}`}
        accessibilityState={{ selected: isActive }}
      >
        <Typography
          variant="body"
          color={isActive ? colors.text : colors.secondaryText}
          style={styles.filterButtonText}
        >
          {label}
        </Typography>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <PageHeader title="Your devices" onBack={handleBack} />

      {/* Main Content */}
      <View style={styles.content}>
        <View style={styles.contentContainer}>
          {(deviceError || homesError || roomsError) && <View style={{ paddingVertical: Spacing.sm }}>
            <Typography variant="body" color={colors.error}>{deviceError ? MyDevicesConstants.errorLoadingDevices : 'Some home or room information could not be loaded.'}</Typography>
            <TouchableOpacity accessibilityRole="button" onPress={handleRefresh}><Typography variant="body" color={colors.secondaryText}>Try again</Typography></TouchableOpacity>
          </View>}
          {isLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={colors.primary.base} />
              <Typography variant="body" color={colors.secondaryText} style={styles.loadingText}>
                {MyDevicesConstants.loadingMessage}
              </Typography>
            </View>
          ) : devices.length === 0 && deviceError ? (
            <ScrollView contentContainerStyle={{ flexGrow: 1 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />} />
          ) : devices.length === 0 ? (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}>
              <View style={styles.emptyContainer}>
                <Typography variant="h3" color={colors.text} style={styles.emptyTitle}>
                  No devices yet
                </Typography>
                <Typography variant="body" color={colors.secondaryText} style={styles.emptyText}>
                  {MyDevicesConstants.noDevicesMessage}
                </Typography>
                {/* Add New Device Card for empty state */}
                <TouchableOpacity
                  style={styles.addNewDeviceCard}
                  onPress={handleAddNewDevice}
                  accessibilityLabel={MyDevicesConstants.addNewDeviceAccessibilityLabel}
                  accessibilityHint={MyDevicesConstants.addNewDeviceAccessibilityHint}
                >
                  <View style={styles.addNewDeviceIcon}>
                    <PlusIcon width={32} height={32} color={colors.primary.base} />
                  </View>
                  <Typography variant="body" color={colors.text} style={styles.addNewDeviceText}>
                    {MyDevicesConstants.addNewDevice}
                  </Typography>
                </TouchableOpacity>
              </View>
            </ScrollView>
          ) : (
            <>
              {/* Search Bar */}
              <View style={styles.searchContainer}>
                <View style={styles.searchIconContainer}>
                  <Lock width={20} height={20} color={colors.secondaryText} />
                </View>
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search devices..."
                  placeholderTextColor={colors.secondaryText}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  returnKeyType="search"
                  accessibilityLabel="Search devices"
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearButton}
                    onPress={() => setSearchQuery('')}
                    accessibilityLabel="Clear search"
                  >
                    <Typography variant="body" color={colors.secondaryText}>
                      ✕
                    </Typography>
                  </TouchableOpacity>
                )}
              </View>

              {/* Filter Tabs */}
              <View style={styles.filterContainer}>
                {renderFilterButton('all', 'All')}
                {renderFilterButton('online', 'Online')}
                {renderFilterButton('offline', 'Offline')}
              </View>

              {/* Device List */}
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
              >
                {/* Section Title with count */}
                <View style={styles.sectionHeader}>
                  <Typography variant="h3" color={colors.text} style={styles.sectionTitle}>
                    My Devices
                  </Typography>
                  <View style={styles.countBadge}>
                    <Typography variant="caption" color={colors.secondaryText} style={styles.countText}>
                      {filteredDevices.length + pendingInvites.length}
                    </Typography>
                  </View>
                </View>

                {pendingInvites.map(renderPendingInvite)}
                {filteredDevices.length === 0 && pendingInvites.length === 0 && !deviceError ? (
                  <View style={styles.noResultsContainer}>
                    <Typography variant="body" color={colors.secondaryText} style={styles.noResultsText}>
                      No devices found
                    </Typography>
                    <Typography variant="caption" color={colors.secondaryText} style={styles.noResultsSubtext}>
                      Try adjusting your search or filter
                    </Typography>
                  </View>
                ) : (
                  <>
                    {/* Device Cards */}
                    {filteredDevices.map(renderDeviceCard)}
                  </>
                )}

                {/* Add New Device Card */}
                <TouchableOpacity
                  style={styles.addNewDeviceCard}
                  onPress={handleAddNewDevice}
                  accessibilityLabel={MyDevicesConstants.addNewDeviceAccessibilityLabel}
                  accessibilityHint={MyDevicesConstants.addNewDeviceAccessibilityHint}
                >
                  <View style={styles.addNewDeviceIcon}>
                    <PlusIcon width={32} height={32} color={colors.primary.base} />
                  </View>
                  <Typography variant="body" color={colors.text} style={styles.addNewDeviceText}>
                    {MyDevicesConstants.addNewDevice}
                  </Typography>
                </TouchableOpacity>
              </ScrollView>
            </>
          )}
        </View>
      </View>

      {/* Bottom Navigation */}
      <BottomNavigation
        items={[
          { key: 'home', label: 'Home', icon: null },
          { key: 'devices', label: 'Devices', icon: null },
          { key: 'energy', label: 'Energy', icon: null },
          { key: 'profile', label: 'Profile', icon: null },
        ]}
        activeKey="devices"
        profile_picture={user?.profile_picture}
        onTabPress={(key: string) => {
          if (key === 'home') {
            router.push('/(app)/home');
          } else if (key === 'devices') {
            // Already on devices screen
          } else if (key === 'energy') {
            router.push('/(app)/home');
          } else if (key === 'profile' || key === 'energy') { router.push({ pathname: '/(app)/home', params: { tab: key } }); }
        }}
      />

      {/* Profile Modal */}
      <ProfilePage
        visible={showProfile}
        onClose={() => setShowProfile(false)}
        userData={user ? {
          name: user.first_name || null,
          email: userEmail,
          profilePicture: user.profile_picture || null,
          homesCount: Object.keys(homes).length
        } : undefined}
        onAddDevice={() => {
          setShowProfile(false);
          router.push('/(devices)/AddDevice2');
        }}
        onMyHomes={() => {
          setShowProfile(false);
          router.push('/(profile actions)/myHomes');
        }}
        onInviteFamily={() => {
          setShowProfile(false);
          // Handle invite family
        }}
        onAccountSettings={() => {
          setShowProfile(false);
          router.push('/(profile actions)/AccountSettings');
        }}
        onHelpSupport={() => {
          setShowProfile(false);
          router.push('/(profile actions)/Help&support');
        }}
      />
    </View>
  );
};

const styles = {
  container: {
    flex: 1,
    backgroundColor: '#F3F5F8',
  },
  header: {
    backgroundColor: colors.navBarBackground,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xxl + 10,
    paddingBottom: Spacing.md,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
  },
  headerLeft: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flex: 1,
    gap: Spacing.sm,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  headerTextContainer: {
    flex: 1,
  },
  headerTitle: {
    fontSize: scaleFont(20),
    fontWeight: '600' as const,
    marginBottom: 2,
  },
  headerSubtitle: {
    fontSize: scaleFont(14),
    opacity: 0.8,
  },
  content: {
    flex: 1,
    backgroundColor: '#F3F5F8',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  contentContainer: {
    flex: 1,
    padding: Spacing.lg,
    paddingBottom: 0,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  loadingText: {
    marginTop: Spacing.md,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: Spacing.xxl,
  },
  emptyTitle: {
    fontSize: scaleFont(18),
    fontWeight: '600' as const,
    marginBottom: Spacing.xs,
  },
  emptyText: {
    textAlign: 'center' as const,
    marginBottom: Spacing.xl,
  },
  searchContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    marginBottom: Spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchIconContainer: {
    marginRight: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: scaleFont(15),
    color: colors.text,
    padding: 0,
  },
  clearButton: {
    padding: Spacing.xs,
    marginLeft: Spacing.xs,
  },
  filterContainer: {
    flexDirection: 'row' as const,
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  filterButton: {
    flex: 1,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterButtonActive: {
    backgroundColor: colors.primary.base,
    borderColor: colors.primary.base,
  },
  filterButtonText: {
    fontSize: scaleFont(14),
    fontWeight: '600' as const,
  },
  scrollContent: {
    paddingBottom: 100,
  },
  sectionHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    marginBottom: Spacing.md,
  },
  sectionTitle: {
    fontSize: scaleFont(18),
    fontWeight: '600' as const,
  },
  countBadge: {
    backgroundColor: colors.surface,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: 12,
    marginLeft: Spacing.sm,
  },
  countText: {
    fontSize: scaleFont(12),
    fontWeight: '600' as const,
  },
  noResultsContainer: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: Spacing.xxl * 2,
  },
  noResultsText: {
    fontSize: scaleFont(16),
    fontWeight: '600' as const,
    marginBottom: Spacing.xs,
  },
  noResultsSubtext: {
    fontSize: scaleFont(14),
  },
  deviceCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    marginBottom: Spacing.md,
    padding: Spacing.md,
    shadowColor: colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  deviceRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
  },
  deviceIconWrapper: {
    width: scale(56),
    height: scale(56),
    borderRadius: scale(16),
    backgroundColor: colors.primary.base + '20',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: scale(Spacing.md),
  },
  deviceInfo: {
    flex: 1,
  },
  deviceName: {
    fontSize: scaleFont(16),
    fontWeight: '600' as const,
    marginBottom: scale(6),
    lineHeight: scaleFont(20),
  },
  deviceMeta: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    marginBottom: scale(6),
  },
  locationText: {
    fontSize: scaleFont(13),
    flexShrink: 1,
  },
  metaDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.secondaryText,
    opacity: 0.5,
    marginHorizontal: Spacing.xs,
  },
  statusBadge: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start' as const,
    gap: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: scaleFont(12),
    fontWeight: '600' as const,
  },
  chevronContainer: {
    marginLeft: Spacing.sm,
    justifyContent: 'center' as const,
  },
  chevronIcon: {
    fontSize: scaleFont(32),
    lineHeight: scaleFont(32),
    opacity: 0.3,
  },
  addNewDeviceCard: {
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    borderStyle: 'dashed' as const,
    borderRadius: scale(16),
    paddingVertical: scale(Spacing.xl),
    paddingHorizontal: scale(Spacing.lg),
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginTop: scale(Spacing.sm),
  },
  addNewDeviceIcon: {
    width: scale(60),
    height: scale(60),
    borderRadius: scale(30),
    backgroundColor: colors.primary.base + '20',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginBottom: scale(Spacing.sm),
  },
  addNewDeviceText: {
    fontSize: scaleFont(15),
    fontWeight: '600' as const,
  },
};

export default MyDevices;
