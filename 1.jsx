import React, { useState, useEffect, useRef, useCallback } from 'react';
import { initializeApp } from 'firebase/app';
import { 
    getFirestore, 
    doc, 
    onSnapshot, 
    updateDoc, 
    arrayUnion, 
    serverTimestamp,
    setDoc,
    collection,
    query,
    where,
    getDocs,
    setLogLevel,
    deleteField,
    getDoc
} from 'firebase/firestore';
import { 
    Send, User, Sun, Moon, Plus, MessageSquare, Users, X, Hash, Menu, Link, LogIn, UserPlus, Zap, 
    ToggleLeft, ToggleRight, Circle, Check, Edit3, Save, Github, Loader2
} from 'lucide-react'; 

// --- Global Variable Access (MANDATORY) ---
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : null;
// Removed __initial_auth_token since we no longer use Firebase Auth

// --- Constants for Firestore ---
const CHAT_COLLECTION_ID = 'chats'; 
const GROUP_COLLECTION_ID = 'groups'; 
const USER_MAP_COLLECTION = 'user_map'; 
const TYPING_STATUS_COLLECTION = 'typing_status'; 
const USERNAME_STORAGE_KEY = 'chat_github_username'; // Key for local storage

// Utility to generate a unique 6-digit ID (simple hex for display)
const generate6DigitId = () => Math.floor(100000 + Math.random() * 900000).toString();

// --- Components ---

/**
 * InitialAvatar Component: Generates a circular avatar with the first letter of the name.
 * Uses the userId (Unique Username) for deterministic color assignment.
 */
const InitialAvatar = ({ name, userId, size = 'h-8 w-8 text-sm' }) => {
    // Fallback to a default name if necessary
    const normalizedName = name || 'User';
    const firstLetter = normalizedName.trim().charAt(0).toUpperCase();

    // Deterministic color hashing based on the userId (Unique Username)
    const getColorClasses = (input) => {
        if (!input) return 'bg-gray-500';
        
        let hash = 0;
        for (let i = 0; i < input.length; i++) {
            hash = input.charCodeAt(i) + ((hash << 5) - hash);
        }
        
        const colors = [
            'bg-red-500', 'bg-blue-500', 'bg-green-600', 'bg-purple-600',
            'bg-yellow-600', 'bg-pink-500', 'bg-indigo-600', 'bg-teal-500', 
            'bg-orange-600', 'bg-cyan-600'
        ];
        
        const index = Math.abs(hash % colors.length);
        return colors[index];
    };

    const colorClass = getColorClasses(userId || normalizedName);

    return (
        <div
            className={`
                ${size} ${colorClass}
                flex items-center justify-center
                rounded-full text-white
                font-bold shadow-sm
                flex-shrink-0
                select-none
            `}
            title={normalizedName}
        >
            {firstLetter}
        </div>
    );
};


/**
 * Component to detect and render links within a message text as a stylized preview card.
 */
const LinkRenderer = ({ text, theme }) => {
    const urlRegex = /(https?:\/\/[^\s]+)/gi;
    const parts = text.split(urlRegex);

    return (
        <div className="text-sm break-words whitespace-pre-wrap">
            {parts.map((part, index) => {
                if (part.match(urlRegex)) {
                    const isSpecialPreview = part.includes('google.com') || part.includes('gemini.google.com');
                    let displayTitle = 'Web Link';
                    let displayHost = 'Link';
                    
                    try {
                        const url = new URL(part);
                        displayTitle = isSpecialPreview ? 'Google / Service' : url.hostname.replace('www.', '');
                        displayHost = url.hostname;
                    } catch (e) {
                        displayHost = part;
                    }

                    return (
                        <div 
                            key={index} 
                            className={`mt-2 p-4 rounded-xl border-l-4 font-normal shadow-sm ${theme.secondaryBg} ${isSpecialPreview ? 'border-indigo-500' : 'border-gray-500'} transition-colors duration-300`}
                        >
                            <a 
                                href={part} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-indigo-400 font-semibold hover:underline block truncate text-base flex items-center"
                            >
                                <Link className="w-4 h-4 mr-2" />
                                {displayTitle}
                            </a>
                            
                            <p className={`text-xs mt-1 ${theme.otherTimeText} truncate`}>
                                {displayHost}
                            </p>
                        </div>
                    );
                }
                return <span key={index}>{part}</span>;
            })}
        </div>
    );
};


// Modal for adding a user by their 6475 Number (DM creation)
const AddUserModal = ({ isOpen, onClose, db, userId, my6475Number, onChatCreated, theme }) => {
    const [targetNumber, setTargetNumber] = useState('');
    const [status, setStatus] = useState('');

    const createDmChat = async (targetId, targetNum) => {
        // 2. Determine a unique ID for the DM chat (sorted UIDs ensure consistency)
        const sortedIds = [userId, targetId].sort();
        const dmId = `dm_${sortedIds[0]}_${sortedIds[1]}`;
        const chatName = `${userId} & ${targetId}`; // Use UserIDs (Unique Username) for unique name

        // 3. Create or update the chat document
        const chatDocRef = doc(db, `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${dmId}`);
        
        await setDoc(chatDocRef, {
            name: chatName, 
            participants: sortedIds,
            isDM: true,
            lastUpdated: serverTimestamp(),
            messages: arrayUnion({
                senderId: 'SYSTEM',
                text: `DM started with user ${targetNum}.`,
                timestamp: Date.now(),
                type: 'system'
            })
        }, { merge: true });

        setStatus(`DM with ${targetNum} created!`);
        setTargetNumber('');
        setTimeout(() => {
            onChatCreated(dmId, true);
            onClose();
        }, 1000);
    }

    const handleAddUser = async () => {
        setStatus('Searching...');
        const number = targetNumber.trim();

        if (number === my6475Number) {
            setStatus('Error: Cannot DM yourself.');
            return;
        }

        try {
            // 1. Find the target user's Unique Username (which is the userId) using their 6475 Number
            const mapRef = collection(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`);
            const q = query(mapRef, where('number', '==', number));
            const snapshot = await getDocs(q);

            if (snapshot.empty) {
                setStatus(`Error: User with number ${number} not found.`);
                return;
            }

            const targetUserDoc = snapshot.docs[0];
            const targetUserId = targetUserDoc.data().userId; // This is now the Unique Username
            
            await createDmChat(targetUserId, number);

        } catch (e) {
            console.error("Error creating DM:", e);
            setStatus(`Error: Failed to start DM. ${e.message}`);
        }
    };
    
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black bg-opacity-50 p-4">
            <div className={`w-full max-w-md p-6 rounded-2xl ${theme.shadow} ${theme.sidebarBg} ${theme.text}`}>
                <div className="flex justify-between items-center mb-4 border-b pb-2 border-gray-700/50">
                    <h3 className="text-xl font-bold text-indigo-400 flex items-center"><User className="w-5 h-5 mr-2"/> Start New DM</h3>
                    <button onClick={onClose} className={`p-1 rounded-full ${theme.hoverBg}`}>
                        <X className="w-6 h-6" />
                    </button>
                </div>
                
                <p className="text-sm mb-4 text-gray-400">Enter the 6-digit "6475 Number" of the user you want to chat with.</p>
                
                <input
                    type="text"
                    value={targetNumber}
                    onChange={(e) => setTargetNumber(e.target.value.replace(/\D/g, '').substring(0, 6))}
                    placeholder="Enter 6-digit number..."
                    maxLength="6"
                    className={`w-full p-3 rounded-xl mb-4 ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors`}
                />
                <button
                    onClick={handleAddUser}
                    disabled={targetNumber.length !== 6 || status.includes('Searching') || status.includes('Connecting')}
                    className="w-full py-3 bg-indigo-600 text-white font-semibold rounded-xl hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.01] shadow-lg disabled:bg-gray-500 flex items-center justify-center"
                >
                    {status.includes('Searching') || status.includes('Connecting') ? <><Zap className="w-5 h-5 mr-2 animate-pulse"/> Connecting...</> : 'Start DM'}
                </button>

                {status && (
                    <p className={`mt-4 text-sm font-semibold ${status.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>{status}</p>
                )}
            </div>
        </div>
    );
};


const CreateGroupModal = ({ isOpen, onClose, db, userId, my6475Number, onChatCreated, theme }) => {
    const [groupName, setGroupName] = useState('');
    const [status, setStatus] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleCreateGroup = async () => {
        const name = groupName.trim();
        if (name.length < 3) {
            setStatus('Error: Group name must be at least 3 characters.');
            return;
        }

        setIsLoading(true);
        setStatus('Creating group...');

        try {
            const groupsColRef = collection(db, `artifacts/${appId}/public/data/${GROUP_COLLECTION_ID}`);
            const newGroupRef = doc(groupsColRef);
            const newGroupId = newGroupRef.id;

            await setDoc(newGroupRef, {
                id: newGroupId,
                name: name,
                ownerId: userId,
                createdAt: serverTimestamp(),
            });

            const chatDocRef = doc(db, `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${newGroupId}`);
            await setDoc(chatDocRef, {
                name: name,
                participants: [userId], 
                isDM: false,
                lastUpdated: serverTimestamp(),
                messages: arrayUnion({
                    senderId: 'SYSTEM',
                    text: `${userId} created the group "${name}".`, // Use Unique Username
                    timestamp: Date.now(),
                    type: 'system'
                })
            });

            setStatus(`Group "${name}" created successfully!`);
            setGroupName('');
            setTimeout(() => {
                onChatCreated(newGroupId, false);
                onClose();
            }, 1000);

        } catch (e) {
            console.error("Error creating group:", e);
            setStatus(`Error: Failed to create group. ${e.message}`);
        } finally {
            setIsLoading(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black bg-opacity-50 p-4">
            <div className={`w-full max-w-md p-6 rounded-2xl ${theme.shadow} ${theme.sidebarBg} ${theme.text}`}>
                <div className="flex justify-between items-center mb-4 border-b pb-2 border-gray-700/50">
                    <h3 className="text-xl font-bold text-green-400 flex items-center"><Users className="w-5 h-5 mr-2"/> Create New Group</h3>
                    <button onClick={onClose} className={`p-1 rounded-full ${theme.hoverBg}`}>
                        <X className="w-6 h-6" />
                    </button>
                </div>
                
                <p className="text-sm mb-4 text-gray-400">Give your new public group a name.</p>
                
                <input
                    type="text"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="Enter group name (e.g., Design Team)"
                    maxLength="50"
                    className={`w-full p-3 rounded-xl mb-4 ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors`}
                />
                <button
                    onClick={handleCreateGroup}
                    disabled={groupName.trim().length < 3 || isLoading}
                    className="w-full py-3 bg-green-600 text-white font-semibold rounded-xl hover:bg-green-700 transition duration-150 transform hover:scale-[1.01] shadow-lg disabled:bg-gray-500 flex items-center justify-center"
                >
                    {isLoading ? <><Zap className="w-5 h-5 mr-2 animate-pulse"/> Creating...</> : 'Create Group'}
                </button>

                {status && (
                    <p className={`mt-4 text-sm font-semibold ${status.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>{status}</p>
                )}
            </div>
        </div>
    );
};


const ManageGroupModal = ({ isOpen, onClose, db, currentChatId, chatData, userId, my6475Number, theme }) => {
    const [targetNumber, setTargetNumber] = useState('');
    const [status, setStatus] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleAddMember = async () => {
        const number = targetNumber.trim();

        if (number === my6475Number) {
            setStatus('Error: You are already in the group!');
            return;
        }
        
        if (number.length !== 6) {
            setStatus('Error: Please enter a 6-digit number.');
            return;
        }
        
        if (!chatData || !currentChatId) {
            setStatus('Error: No active chat selected.');
            return;
        }

        setIsLoading(true);
        setStatus('Searching for user...');

        try {
            const mapRef = collection(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`);
            const q = query(mapRef, where('number', '==', number));
            const snapshot = await getDocs(q);

            if (snapshot.empty) {
                setStatus(`Error: User with number ${number} not found.`);
                setIsLoading(false);
                return;
            }

            const targetUserDoc = snapshot.docs[0];
            const targetUserId = targetUserDoc.data().userId; // This is the Unique Username

            if (chatData.participants && chatData.participants.includes(targetUserId)) {
                setStatus(`User ${number} is already a member of this group.`);
                setIsLoading(false);
                return;
            }

            const chatDocRef = doc(db, `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${currentChatId}`);
            
            await updateDoc(chatDocRef, {
                participants: arrayUnion(targetUserId),
                lastUpdated: serverTimestamp(),
                messages: arrayUnion({
                    senderId: 'SYSTEM',
                    text: `${userId} added user ${targetUserId} to the group.`,
                    timestamp: Date.now(),
                    type: 'system'
                })
            });

            setStatus(`User ${targetUserId} added successfully!`);
            setTargetNumber('');
            setTimeout(() => {
                onClose(); 
            }, 1000);

        } catch (e) {
            console.error("Error adding member:", e);
            setStatus(`Error: Failed to add member. ${e.message}`);
        } finally {
            setIsLoading(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black bg-opacity-50 p-4">
            <div className={`w-full max-w-md p-6 rounded-2xl ${theme.shadow} ${theme.sidebarBg} ${theme.text}`}>
                <div className="flex justify-between items-center mb-4 border-b pb-2 border-gray-700/50">
                    <h3 className="text-xl font-bold text-green-400 flex items-center"><UserPlus className="w-5 h-5 mr-2"/> Add Member to "{chatData?.name || 'Group'}"</h3>
                    <button onClick={onClose} className={`p-1 rounded-full ${theme.hoverBg}`}>
                        <X className="w-6 h-6" />
                    </button>
                </div>
                
                <p className="text-sm mb-4 text-gray-400">Enter the 6-digit "6475 Number" of the person you want to invite.</p>
                
                <input
                    type="text"
                    value={targetNumber}
                    onChange={(e) => setTargetNumber(e.target.value.replace(/\D/g, '').substring(0, 6))}
                    placeholder="Enter 6-digit number..."
                    maxLength="6"
                    className={`w-full p-3 rounded-xl mb-4 ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors`}
                />
                
                <button
                    onClick={handleAddMember}
                    disabled={targetNumber.length !== 6 || isLoading}
                    className="w-full py-3 bg-indigo-600 text-white font-semibold rounded-xl hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.01] shadow-lg disabled:bg-gray-500 flex items-center justify-center"
                >
                    {isLoading ? <><Zap className="w-5 h-5 mr-2 animate-pulse"/> Processing...</> : <><UserPlus className="w-5 h-5 mr-2"/> Add Member</>}
                </button>

                {status && (
                    <p className={`mt-4 text-sm font-semibold ${status.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>{status}</p>
                )}
            </div>
        </div>
    );
};


/**
 * Component for managing the user's display name.
 */
const DisplayNameSettings = ({ db, userId, currentName, onNameUpdate, theme }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [newName, setNewName] = useState(currentName);
    const [status, setStatus] = useState('');

    useEffect(() => {
        setNewName(currentName);
    }, [currentName]);

    const handleSave = async () => {
        const trimmedName = newName.split(' | ')[0].trim();
        if (trimmedName.length < 3) {
            setStatus('Name must be at least 3 characters.');
            return;
        }

        setStatus('Saving...');
        setIsEditing(false); 

        try {
            // Note: The document ID is the Unique Username (userId)
            const userMapDocRef = doc(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`, userId);
            await updateDoc(userMapDocRef, {
                displayName: trimmedName
            });
            onNameUpdate(trimmedName);
            setStatus('Name saved!');
            setTimeout(() => setStatus(''), 2000);
        } catch (e) {
            console.error("Error updating display name:", e);
            setStatus(`Error: Failed to save name. ${e.message}`);
            setIsEditing(true); // Re-enable editing on failure
        }
    };

    const currentDisplayName = currentName.split(' | ')[0];
    const currentNumber = currentName.split(' | ')[1];

    return (
        <div className={`mt-3 p-3 rounded-xl ${theme.secondaryBg} border ${theme.sidebarBorder} shadow-inner`}>
            <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase text-indigo-400">Your Identity</p>
                <button
                    onClick={() => isEditing ? handleSave() : setIsEditing(true)}
                    className={`p-1 rounded-full text-sm transition ${theme.hoverBg} ${isEditing ? 'text-green-400' : 'text-gray-400'}`}
                    title={isEditing ? 'Save Name' : 'Edit Name'}
                    disabled={status.includes('Saving')}
                >
                    {status.includes('Saving') ? <Zap className="w-4 h-4 animate-pulse"/> : isEditing ? <Save className="w-4 h-4"/> : <Edit3 className="w-4 h-4"/>}
                </button>
            </div>
            
            <div className="mt-2">
                <div className="flex flex-col mb-1">
                    <p className={`text-sm font-mono ${theme.otherTimeText}`}>6475 Number:</p>
                    <p className="text-lg font-mono text-indigo-400 font-bold">{currentNumber}</p>
                </div>
                
                <div className="flex flex-col mb-1">
                    <p className={`text-sm font-mono ${theme.otherTimeText}`}>Chat ID (Username):</p>
                    <div className="flex items-center space-x-2">
                        <Github className="w-5 h-5 text-gray-400"/>
                        <p className="text-lg font-bold truncate">{userId}</p>
                    </div>
                    <p className={`text-xs ${theme.otherTimeText} mt-1`}>
                        This is your unique, system-wide identifier.
                    </p>
                </div>

                <div className="flex flex-col">
                    <p className={`text-sm font-mono ${theme.otherTimeText}`}>Display Name:</p>
                    {isEditing ? (
                        <input
                            type="text"
                            value={newName.split(' | ')[0]}
                            onChange={(e) => setNewName(e.target.value + ` | ${currentNumber}`)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSave()}
                            placeholder="Your Display Name"
                            maxLength="30"
                            className={`w-full p-2 text-base rounded-lg ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500`}
                        />
                    ) : (
                        <div className="flex items-center space-x-2">
                            <InitialAvatar name={currentDisplayName} userId={userId} size="h-6 w-6 text-xs" />
                            <p className="text-lg font-bold truncate">{currentDisplayName}</p>
                        </div>
                    )}
                </div>
            </div>
            
            {status && <p className={`text-xs mt-2 ${status.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>{status}</p>}
        </div>
    );
};

// Updated Component for simple username login
const UsernameLoginScreen = ({ onLogin, theme }) => {
    const [username, setUsername] = useState('');
    const [error, setError] = useState('');

    const handleLogin = (e) => {
        e.preventDefault();
        const trimmedUsername = username.trim();
        if (trimmedUsername.length < 3) {
            setError('Username must be at least 3 characters.');
            return;
        }
        // Allows letters, numbers, hyphens, and underscores (GitHub format)
        if (!/^[a-zA-Z0-9_-]+$/.test(trimmedUsername)) {
            setError('Username can only contain letters, numbers, hyphens, and underscores.');
            return;
        }
        
        onLogin(trimmedUsername);
    };

    return (
        <div className={`flex items-center justify-center min-h-screen ${theme.bg} p-4`}>
            <div className={`w-full max-w-sm p-8 rounded-2xl ${theme.sidebarBg} ${theme.shadow} ${theme.text} text-center`}>
                <Github className="w-10 h-10 text-indigo-500 mx-auto mb-4"/>
                <h1 className="text-2xl font-bold mb-2">Create Your Unique Chat ID</h1>
                <p className={`text-sm mb-6 ${theme.otherTimeText}`}>
                    Choose a unique username (like a GitHub handle). This is your identity in the chat.
                    <br/>
                    <strong className="text-indigo-400">No GitHub account required.</strong>
                </p>

                <form onSubmit={handleLogin}>
                    <input
                        type="text"
                        value={username}
                        onChange={(e) => { setUsername(e.target.value); setError(''); }}
                        placeholder="Choose a unique username"
                        maxLength="30"
                        className={`w-full p-3 rounded-xl mb-4 ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors`}
                    />
                    <button
                        type="submit"
                        className="w-full py-3 bg-indigo-600 text-white font-semibold rounded-xl hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.01] shadow-lg flex items-center justify-center"
                    >
                        <LogIn className="w-5 h-5 mr-2"/> Start Chatting
                    </button>
                    {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
                </form>
            </div>
        </div>
    );
};


// --- Main App Component ---

const App = () => {
    const [db, setDb] = useState(null);
    // userId is now the Unique Username
    const [userId, setUserId] = useState(null); 
    const [my6475Number, setMy6475Number] = useState(null);
    const [myDisplayName, setMyDisplayName] = useState(null); 
    const [isAuthReady, setIsAuthReady] = useState(false);
    
    // Presence States
    const [allUserStatuses, setAllUserStatuses] = useState({}); 
    const [showOnlinePreference, setShowOnlinePreference] = useState(true); 

    // Conversation States
    const [chatRooms, setChatRooms] = useState([]); 
    const [dmConversations, setDmConversations] = useState([]); 
    const [activeTab, setActiveTab] = useState('dms'); 

    const [currentChatId, setCurrentChatId] = useState(null);
    const [chatData, setChatData] = useState(null);
    const [currentChatInfo, setCurrentChatInfo] = useState(null);

    // Typing Indicator States
    const [typingUsers, setTypingUsers] = useState([]); 
    const [isCurrentlyTyping, setIsCurrentlyTyping] = useState(false); 
    const debouncedStopTypingRef = useRef(null); 

    // UI States
    const [messageInput, setMessageInput] = useState('');
    const [error, setError] = useState('');
    const [isSidebarOpen, setIsSidebarOpen] = useState(false); 
    const [isAddModalOpen, setIsAddModalOpen] = useState(false); 
    const [isCreateGroupModalOpen, setIsCreateGroupModalOpen] = useState(false); 
    const [isManageGroupModalOpen, setIsManageGroupModal] = useState(false); 
    const [isInitializingUser, setIsInitializingUser] = useState(false);
    
    const messagesEndRef = useRef(null);
    
    // Theme State and Persistence
    const [isDarkMode, setIsDarkMode] = useState(() => {
        const storedTheme = localStorage.getItem('theme');
        return storedTheme === 'light' ? false : true; 
    });

    useEffect(() => {
        localStorage.setItem('theme', isDarkMode ? 'dark' : 'light');
    }, [isDarkMode]);

    const toggleTheme = () => setIsDarkMode(prev => !prev);

    // Define theme classes based on state
    const theme = {
        bg: isDarkMode ? 'bg-gray-950' : 'bg-white', 
        text: isDarkMode ? 'text-gray-100' : 'text-gray-800',
        headerBg: isDarkMode ? 'bg-gray-900' : 'bg-white shadow-sm border-b border-gray-100',
        secondaryBg: isDarkMode ? 'bg-gray-800' : 'bg-gray-100', 
        chatBg: isDarkMode ? 'bg-gray-950' : 'bg-white', 
        inputBg: isDarkMode ? 'bg-gray-800' : 'bg-gray-50', 
        inputBorder: isDarkMode ? 'border-gray-700' : 'border-gray-200',
        userBubbleBg: 'bg-indigo-600', 
        otherBubbleBg: isDarkMode ? 'bg-gray-800' : 'bg-gray-100', 
        otherBubbleText: isDarkMode ? 'text-gray-100' : 'text-gray-800',
        otherSenderText: isDarkMode ? 'text-green-400' : 'text-green-600',
        otherTimeText: isDarkMode ? 'text-gray-400' : 'text-gray-500',
        sidebarBg: isDarkMode ? 'bg-gray-900' : 'bg-white', 
        sidebarBorder: isDarkMode ? 'border-gray-800' : 'border-gray-200',
        hoverBg: isDarkMode ? 'hover:bg-gray-800' : 'hover:bg-indigo-50',
        activeBg: isDarkMode ? 'bg-indigo-800/50' : 'bg-indigo-100/70', 
        tabText: isDarkMode ? 'text-gray-300' : 'text-gray-600',
        shadow: 'shadow-lg' 
    };
    
    // Helper to open the correct modal based on active tab
    const handleOpenAdd = () => {
        if (activeTab === 'dms') {
            setIsAddModalOpen(true);
        } else {
            setIsCreateGroupModalOpen(true);
        }
    };
    
    // Function to update user's online status in Firestore
    const updateUserStatus = useCallback(async (isOnline) => {
        if (!db || !userId) return;
        
        // Doc ID is the Unique Username (userId)
        const userMapDocRef = doc(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`, userId);
        
        try {
            await updateDoc(userMapDocRef, {
                isOnline: isOnline,
                lastActive: serverTimestamp(),
            });
        } catch (e) {
            // This can fail if the user document hasn't been created yet, which is fine
            console.debug("Failed to update status (likely due to missing user doc):", e.message);
        }
    }, [db, userId]);
    
    // Function to toggle the user's preferred appearance
    const toggleShowOnline = useCallback(async () => {
        if (!db || !userId) return;

        const newState = !showOnlinePreference;
        setShowOnlinePreference(newState);
        
        const userMapDocRef = doc(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`, userId);
        
        try {
            await updateDoc(userMapDocRef, {
                showOnline: newState
            });
        } catch (e) {
            console.error("Failed to toggle showOnline preference:", e);
            setShowOnlinePreference(!newState);
        }
    }, [db, userId, showOnlinePreference]);


    // 1. Firebase Initialization and Unique Username Flow
    useEffect(() => {
        if (!firebaseConfig) return;

        setLogLevel('debug');

        const app = initializeApp(firebaseConfig);
        const firestore = getFirestore(app);
        setDb(firestore);

        // Check local storage for existing username
        const storedUsername = localStorage.getItem(USERNAME_STORAGE_KEY);
        if (storedUsername) {
            setUserId(storedUsername);
        } else {
            // If no username, show the login screen
            setIsAuthReady(true);
        }
        
        // Window unload handler to set status to offline
        const handleUnload = () => {
            if (userId && db) {
                // Use navigator.sendBeacon for best-effort unload status update
                // Note: Relying on the updateDoc call in the cleanup/logout instead for reliability.
                updateUserStatus(false);
            }
        };

        window.addEventListener('beforeunload', handleUnload);

        return () => {
            window.removeEventListener('beforeunload', handleUnload);
            // Update status to offline when component unmounts or beforeunload fires
            updateUserStatus(false); 
        };
    }, [firebaseConfig, updateUserStatus, userId]);


    const initializeUserIdentity = useCallback(async (username) => {
        if (!db) return;

        setIsInitializingUser(true);
        localStorage.setItem(USERNAME_STORAGE_KEY, username);
        setUserId(username); // Set userId now to trigger data listeners
        
        const userMapDocRef = doc(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`, username);
        
        try {
            const userMapSnap = await getDoc(userMapDocRef);
            
            let userNumber = null;
            let userShowOnline = true;
            let userDisplayName = username; // Default display name is the username
            
            if (!userMapSnap.exists()) {
                // New user - generate unique 6475 number
                let isUnique = false;
                let newNumber = '';
                while (!isUnique) {
                    newNumber = generate6DigitId();
                    const checkQ = query(collection(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`), where('number', '==', newNumber));
                    const checkSnap = await getDocs(checkQ);
                    if (checkSnap.empty) {
                        isUnique = true;
                    }
                }

                userNumber = newNumber;
                
                // Initial write for new user including presence data
                await setDoc(userMapDocRef, { 
                    userId: username, // Storing the username as the ID field
                    number: newNumber, 
                    displayName: userDisplayName,
                    isOnline: true, 
                    showOnline: true,
                    lastActive: serverTimestamp() 
                }, { merge: true });
            } else {
                // Returning user - load existing data
                const userData = userMapSnap.data();
                userNumber = userData.number;
                userShowOnline = userData.showOnline !== undefined ? userData.showOnline : true;
                userDisplayName = userData.displayName || username; 
                
                // Update online status
                await updateDoc(userMapDocRef, { isOnline: true, lastActive: serverTimestamp() });
            }

            setMy6475Number(userNumber);
            setMyDisplayName(`${userDisplayName} | ${userNumber}`); 
            setShowOnlinePreference(userShowOnline); 
            setIsAuthReady(true); // Now we are ready to fetch chat data
            
        } catch (e) {
            console.error("User initialization failed:", e);
            // Fallback for failed initialization
            setIsAuthReady(true);
        } finally {
            setIsInitializingUser(false);
        }
    }, [db]);
    
    // 1.5 Effect to trigger identity initialization once DB and userId are known
    useEffect(() => {
        if (db && userId && !my6475Number && !isInitializingUser) {
            // my6475Number check prevents running if already initialized
            initializeUserIdentity(userId); 
        } else if (db && !userId) {
            setIsAuthReady(true); // Ready to show login screen
        }
    }, [db, userId, initializeUserIdentity, my6475Number, isInitializingUser]);


    // Handler for updating the local display name state
    const handleLocalDisplayNameUpdate = (name) => {
        if (my6475Number) {
            setMyDisplayName(`${name} | ${my6475Number}`);
        }
    };


    // 2. Listener for ALL User Statuses (PRESENCE)
    useEffect(() => {
        // Only run if DB is ready and we have a logged-in ID
        if (!db || !userId) return;

        const usersColRef = collection(db, `artifacts/${appId}/public/data/${USER_MAP_COLLECTION}`);
        
        const unsubscribe = onSnapshot(usersColRef, (snapshot) => {
            const statuses = {};
            snapshot.docs.forEach(doc => {
                const data = doc.data();
                // Doc ID is the Unique Username (userId)
                const currentUserId = doc.id; 

                // Apply 'showOnline' preference to determine perceived status
                const isPerceivedOnline = data.isOnline && (data.showOnline === undefined ? true : data.showOnline);
                
                // Ensure displayName exists for avatar generation, falling back to a user name
                const resolvedDisplayName = data.displayName || currentUserId;

                statuses[currentUserId] = { 
                    ...data, 
                    displayName: resolvedDisplayName,
                    isPerceivedOnline: isPerceivedOnline,
                    userId: currentUserId, // Ensure the ID is present in the status object
                };
                
                // If it's the current user, update local state if it changed externally
                if (currentUserId === userId) {
                    if (data.showOnline !== undefined && data.showOnline !== showOnlinePreference) {
                        setShowOnlinePreference(data.showOnline);
                    }
                    // Update local name if it changed from another device
                    const currentLocalName = myDisplayName?.split(' | ')[0];
                    if (data.displayName && data.displayName !== currentLocalName) {
                        handleLocalDisplayNameUpdate(data.displayName);
                    }
                }
            });
            setAllUserStatuses(statuses);

        }, (e) => {
            console.error("User status subscription error:", e);
        });

        return () => unsubscribe();
    }, [db, userId, showOnlinePreference, myDisplayName]); 


    // 3. Listener for Public Group Rooms and DMs
    useEffect(() => {
        if (!db || !userId) return;

        const chatsColRef = collection(db, `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}`);
        
        const unsubscribe = onSnapshot(chatsColRef, (snapshot) => {
            const allChats = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
            }));
            
            const dms = allChats
                .filter(chat => chat.isDM && chat.participants?.includes(userId))
                .map(data => {
                    // Determine the other user's ID (Unique Username) for DM display
                    const otherUserUserId = data.participants.find(id => id !== userId);
                    const otherUserInfo = allUserStatuses[otherUserUserId];
                    
                    const otherUserNumber = otherUserInfo?.number || 'Unknown User';
                    const otherUserName = otherUserInfo?.displayName || otherUserUserId || otherUserNumber;

                    return {
                        ...data,
                        name: otherUserName, 
                        icon: User, 
                        otherUserUserId: otherUserUserId, // Store the other ID for avatar
                    };
                });
            setDmConversations(dms);
            
            const groups = allChats
                .filter(chat => !chat.isDM)
                .map(data => ({
                    ...data,
                    icon: Users
                }));
            setChatRooms(groups);


            if (!currentChatId) {
                if (activeTab === 'dms' && dms.length > 0) {
                    setCurrentChatId(dms[0].id);
                } else if (activeTab === 'groups' && groups.length > 0) {
                    setCurrentChatId(groups[0].id);
                }
            }
            
            const currentChatExists = [...dms, ...groups].some(c => c.id === currentChatId);
            if(currentChatId && !currentChatExists) {
                 setCurrentChatId(null);
            }
            
        }, (e) => {
            console.error("Chat list subscription error:", e);
        });

        return () => unsubscribe();
    }, [db, userId, currentChatId, activeTab, allUserStatuses]); // Dependency on allUserStatuses to resolve DM names


    // 4. Listener for Messages in the Current Chat
    useEffect(() => {
        if (!db || !userId || !currentChatId) {
            setChatData(null);
            setCurrentChatInfo(null);
            return;
        }

        const chatDocPath = `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${currentChatId}`;
        const chatDocRef = doc(db, chatDocPath);
        
        const currentList = activeTab === 'dms' ? dmConversations : chatRooms;
        const currentInfo = currentList.find(c => c.id === currentChatId);
        setCurrentChatInfo(currentInfo);

        const unsubscribe = onSnapshot(chatDocRef, (docSnap) => {
            if (docSnap.exists()) {
                const data = docSnap.data();
                if (!Array.isArray(data.messages)) {
                    data.messages = [];
                }
                setChatData(data);
                setError('');
            } else {
                setChatData(null);
            }
        }, (e) => {
            console.error("Chat subscription error:", e);
            setError(`Error fetching chat: ${e.message}`);
        });

        return () => unsubscribe();
    }, [db, userId, currentChatId, activeTab, dmConversations, chatRooms]);

    // 5. Typing Status Logic
    const updateTypingStatus = useCallback(async (isTyping) => {
        if (!db || !userId || !currentChatId) return;

        const statusDocPath = `artifacts/${appId}/public/data/${TYPING_STATUS_COLLECTION}/${currentChatId}`;
        const statusDocRef = doc(db, statusDocPath);
        
        // Use userId (Unique Username) for typing status key
        const typingUserDisplayName = myDisplayName?.split(' | ')[0] || userId;

        const typingData = isTyping 
            ? { displayName: typingUserDisplayName, timestamp: Date.now() }
            : deleteField(); 

        try {
            await updateDoc(statusDocRef, {
                [userId]: typingData
            });
        } catch (e) {
            if (e.code === 'not-found' && isTyping) {
                 await setDoc(statusDocRef, { [userId]: typingData }, { merge: true });
            } else {
                console.debug("Typing status operation skipped or failed:", e.message); 
            }
        }
    }, [db, userId, currentChatId, myDisplayName]);

    const handleTyping = (e) => {
        const text = e.target.value;
        setMessageInput(text);
    
        if (!db || !userId || !currentChatId) return;
    
        if (text.length > 0 && !isCurrentlyTyping) {
            updateTypingStatus(true);
            setIsCurrentlyTyping(true);
        } 
        
        if (debouncedStopTypingRef.current) {
            clearTimeout(debouncedStopTypingRef.current);
        }
    
        if (text.length > 0) {
            debouncedStopTypingRef.current = setTimeout(() => {
                updateTypingStatus(false);
                setIsCurrentlyTyping(false);
            }, 3000); 
        } else {
            updateTypingStatus(false);
            setIsCurrentlyTyping(false);
        }
    };

    // Cleanup typing status when chat changes
    useEffect(() => {
        if (!currentChatId && isCurrentlyTyping) {
            updateTypingStatus(false);
            setIsCurrentlyTyping(false);
        }
    }, [currentChatId, isCurrentlyTyping, updateTypingStatus]);


    // 6. Listener for Typing Status 
    useEffect(() => {
        if (!db || !userId || !currentChatId) {
            setTypingUsers([]);
            return;
        }

        const statusDocPath = `artifacts/${appId}/public/data/${TYPING_STATUS_COLLECTION}/${currentChatId}`;
        const statusDocRef = doc(db, statusDocPath);
        
        const unsubscribe = onSnapshot(statusDocRef, (docSnap) => {
            if (docSnap.exists()) {
                const data = docSnap.data();
                const typers = [];
                const now = Date.now();
                
                for (const uid in data) {
                    // uid is the Unique Username in this context
                    if (uid !== userId && data[uid] && data[uid].displayName) {
                        const status = data[uid];
                        if (status.timestamp > now - 4000) {
                            typers.push(status.displayName); // Use display name here
                        }
                    }
                }
                setTypingUsers(typers);
            } else {
                setTypingUsers([]);
            }
        }, (e) => {
            console.error("Typing status subscription error:", e);
        });

        return () => unsubscribe();
    }, [db, userId, currentChatId]);


    // 7. Auto-scroll to bottom on message update
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [chatData, typingUsers]);


    // 8. Message Sending Logic
    const handleSendMessage = async (e) => {
        e?.preventDefault();
        const text = messageInput.trim();
        
        if (!text || !userId || !db || !currentChatId) return;

        if (debouncedStopTypingRef.current) {
            clearTimeout(debouncedStopTypingRef.current);
        }
        updateTypingStatus(false);
        setIsCurrentlyTyping(false);

        const chatDocPath = `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${currentChatId}`;
        const chatDocRef = doc(db, chatDocPath);

        const newMessage = {
            senderId: userId,
            sender6475: my6475Number, 
            text: text,
            timestamp: Date.now(), 
            type: 'text',
        };

        try {
            await updateDoc(chatDocRef, {
                messages: arrayUnion(newMessage),
                lastUpdated: serverTimestamp()
            });
            setMessageInput('');
            setError('');
        } catch (e) {
            console.error("Error sending message:", e);
            setError(`Error sending message: ${e.message}`);
        }
    };
    
    // 9. Join Group Logic
    const handleJoinGroup = async () => {
        if (!userId || !db || !currentChatId || !currentChatInfo || currentChatInfo.isDM) return;
        
        const myName = myDisplayName?.split(' | ')[0] || userId;

        const chatDocPath = `artifacts/${appId}/public/data/${CHAT_COLLECTION_ID}/${currentChatId}`;
        const chatDocRef = doc(db, chatDocPath);

        try {
            await updateDoc(chatDocRef, {
                participants: arrayUnion(userId),
                lastUpdated: serverTimestamp(),
                messages: arrayUnion({
                    senderId: 'SYSTEM',
                    text: `${myName} joined the group.`,
                    timestamp: Date.now(),
                    type: 'system'
                })
            });
            setError(`Successfully joined ${currentChatInfo.name}!`);
            setTimeout(() => setError(''), 3000); 
        } catch (e) {
            console.error("Error joining group:", e);
            setError(`Error joining group: ${e.message}`);
        }
    };

    // Helper for formatting time
    const formatTime = (timestamp) => {
        if (!timestamp) return '...';
        const date = new Date(timestamp);
        return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    };

    // Helper to switch chat
    const handleChatSelection = (id, isDM) => {
        setCurrentChatId(id);
        setActiveTab(isDM ? 'dms' : 'groups');
        setIsSidebarOpen(false); 
        setMessageInput('');
        
        if (isCurrentlyTyping) {
            updateTypingStatus(false);
            setIsCurrentlyTyping(false);
            if (debouncedStopTypingRef.current) {
                clearTimeout(debouncedStopTypingRef.current);
            }
        }
    };
    
    // Helper to switch tabs
    const handleTabChange = (tab) => {
        setActiveTab(tab);
        setCurrentChatId(null);
        setMessageInput('');
        const list = tab === 'dms' ? dmConversations : chatRooms;
        if (list.length > 0) {
            setCurrentChatId(list[0].id);
        }
    };
    
    // Log out (remove local identity)
    const handleLogout = () => {
        updateUserStatus(false); // Set offline status
        localStorage.removeItem(USERNAME_STORAGE_KEY);
        setUserId(null);
        setMy6475Number(null);
        setMyDisplayName(null);
        setChatRooms([]);
        setDmConversations([]);
        setCurrentChatId(null);
        setIsAuthReady(false); // Reset to show login screen
    };


    if (!isAuthReady || isInitializingUser) {
         if (!db) {
            return (
                <div className={`flex items-center justify-center min-h-screen ${theme.bg} ${theme.text}`}>
                    <div className="flex flex-col items-center">
                        <Loader2 className="w-8 h-8 text-indigo-500 animate-spin mb-3"/>
                        <p>Connecting to database...</p>
                    </div>
                </div>
            );
        }
        
        if (!userId) {
             return <UsernameLoginScreen onLogin={initializeUserIdentity} theme={theme} />;
        }
        
         return (
            <div className={`flex items-center justify-center min-h-screen ${theme.bg} ${theme.text}`}>
                <div className="flex flex-col items-center">
                    <Zap className="w-8 h-8 text-indigo-500 animate-pulse mb-3"/>
                    <p>Retrieving your identity and presence...</p>
                </div>
            </div>
        );
    }
    
    // Check if user identity is fully loaded after auth is ready
    if (!my6475Number || !myDisplayName) {
        // Should theoretically be covered by initializeUserIdentity, but safety net
        return (
            <div className={`flex items-center justify-center min-h-screen ${theme.bg} ${theme.text}`}>
                <div className="flex flex-col items-center">
                    <Loader2 className="w-8 h-8 text-indigo-500 animate-spin mb-3"/>
                    <p>Loading user profile data...</p>
                </div>
            </div>
        );
    }

    const currentList = activeTab === 'dms' ? dmConversations : chatRooms;
    const currentChat = currentList.find(c => c.id === currentChatId);
    
    const isParticipant = currentChat && currentChat.isDM || currentChat?.participants?.includes(userId);
    const showJoinButton = currentChat && !currentChat.isDM && !isParticipant;

    const getTypingMessage = () => {
        const count = typingUsers.length;
        if (count === 0) return '';

        const names = typingUsers.slice(0, 3); 
        
        if (count === 1) {
            return `${names[0]} is typing`;
        } else if (count === 2) {
            return `${names[0]} and ${names[1]} are typing`;
        } else {
            return `${names.slice(0, 2).join(', ')} and ${count - 2} others are typing`;
        }
    };
    

    return (
        <div className={`min-h-screen ${theme.bg} flex flex-col antialiased font-sans ${theme.text}`}>
            <style>{`
                @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap');
                body { font-family: 'Inter', sans-serif; }
                .chat-scrollbar::-webkit-scrollbar { width: 8px; }
                .chat-scrollbar::-webkit-scrollbar-thumb { background: ${isDarkMode ? '#4b5563' : '#d1d5db'}; border-radius: 4px; }
                .chat-scrollbar::-webkit-scrollbar-track { background: transparent; }
            `}</style>

            <AddUserModal 
                isOpen={isAddModalOpen} 
                onClose={() => setIsAddModalOpen(false)} 
                db={db} 
                userId={userId}
                my6475Number={my6475Number}
                onChatCreated={handleChatSelection}
                theme={theme}
            />
            
            <CreateGroupModal
                isOpen={isCreateGroupModalOpen}
                onClose={() => setIsCreateGroupModalOpen(false)}
                db={db}
                userId={userId}
                my6475Number={my6475Number}
                onChatCreated={handleChatSelection}
                theme={theme}
            />

            <ManageGroupModal
                isOpen={isManageGroupModalOpen}
                onClose={() => setIsManageGroupModal(false)}
                db={db}
                currentChatId={currentChatId}
                chatData={chatData}
                userId={userId}
                my6475Number={my6475Number}
                theme={theme}
            />

            {/* Main Application Layout */}
            <div className="flex flex-1 overflow-hidden h-screen rounded-2xl md:m-4 md:shadow-2xl">
                
                {/* Mobile Menu Overlay */}
                {isSidebarOpen && (
                    <div className="fixed inset-0 bg-black bg-opacity-50 z-20 md:hidden" onClick={() => setIsSidebarOpen(false)}></div>
                )}
                
                {/* Sidebar (Chat List) */}
                <div className={`fixed inset-y-0 left-0 transform ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:relative md:translate-x-0 w-80 flex-shrink-0 flex flex-col ${theme.sidebarBg} border-r ${theme.sidebarBorder} transition-transform duration-300 ease-in-out z-30`}>
                    
                    {/* Sidebar Header */}
                    <div className={`p-5 ${theme.headerBg} flex flex-col border-b ${theme.sidebarBorder}`}>
                        <div className="flex items-center justify-between mb-3">
                            <h2 className="text-2xl font-extrabold text-indigo-500 flex items-center">
                                <MessageSquare className="w-6 h-6 mr-2"/>
                                6475 Chat
                            </h2>
                            <button 
                                onClick={toggleTheme} 
                                className={`p-2 rounded-full ${theme.secondaryBg} ${theme.text} hover:scale-105 transition hover:bg-indigo-500/20`}
                                title="Toggle Theme"
                            >
                                {isDarkMode ? <Sun className="w-5 h-5 text-yellow-400"/> : <Moon className="w-5 h-5 text-indigo-600"/>}
                            </button>
                            <button 
                                onClick={() => setIsSidebarOpen(false)} 
                                className={`p-2 rounded-full ${theme.hoverBg} md:hidden`}
                            >
                                <X className="w-5 h-6"/>
                            </button>
                        </div>
                        
                        {/* User Identity and Status Toggle */}
                        <DisplayNameSettings 
                            db={db} 
                            userId={userId} 
                            currentName={myDisplayName} 
                            onNameUpdate={handleLocalDisplayNameUpdate} 
                            theme={theme}
                        />

                        {/* Online Status Toggle */}
                        <div className="mt-3 flex justify-between items-center">
                            <button 
                                onClick={toggleShowOnline}
                                className={`flex items-center font-bold px-3 py-1 rounded-full text-xs transition duration-150 ${showOnlinePreference ? 'bg-green-600/20 text-green-400' : 'bg-gray-600/20 text-gray-400'} hover:bg-indigo-500/20`}
                                title={showOnlinePreference ? 'Click to appear offline' : 'Click to appear online'}
                            >
                                {showOnlinePreference ? (
                                    <ToggleRight className="w-4 h-4 mr-1 text-green-500"/> 
                                ) : (
                                    <ToggleLeft className="w-4 h-4 mr-1 text-gray-500"/>
                                )}
                                {showOnlinePreference ? 'Appearing Online' : 'Appearing Offline'}
                            </button>
                            <button
                                onClick={handleLogout}
                                className="text-sm text-red-500 hover:text-red-400 transition flex items-center p-1 rounded-md"
                                title="Log out and clear identity"
                            >
                                <LogOut className="w-4 h-4 mr-1"/> Log out
                            </button>
                        </div>
                    </div>

                    {/* Tab Navigation */}
                    <div className={`flex border-b ${theme.sidebarBorder}`}>
                        <button
                            onClick={() => handleTabChange('dms')}
                            className={`flex-1 py-3 text-center font-bold text-sm transition duration-150 rounded-tl-xl ${activeTab === 'dms' ? `border-b-2 border-indigo-500 ${theme.text}` : `${theme.tabText} ${theme.hoverBg}`}`}
                        >
                            <User className="w-4 h-4 inline mr-1"/> DMs ({dmConversations.length})
                        </button>
                        <button
                            onClick={() => handleTabChange('groups')}
                            className={`flex-1 py-3 text-center font-bold text-sm transition duration-150 rounded-tr-xl ${activeTab === 'groups' ? `border-b-2 border-indigo-500 ${theme.text}` : `${theme.tabText} ${theme.hoverBg}`}`}
                        >
                            <Users className="w-4 h-4 inline mr-1"/> Groups ({chatRooms.length})
                        </button>
                    </div>

                    {/* Chat List and Add Button */}
                    <div className="flex-1 overflow-y-auto chat-scrollbar relative">
                        {currentList.length === 0 && (
                            <div className="p-6 text-sm text-center text-gray-400">
                                <Hash className="w-6 h-6 mx-auto mb-2"/>
                                <p>No {activeTab === 'dms' ? 'DMs' : 'Groups'} yet. Start a new connection!</p>
                            </div>
                        )}
                        {currentList
                            .sort((a, b) => (b.lastUpdated?.toMillis() || 0) - (a.lastUpdated?.toMillis() || 0))
                            .map((chat) => {
                                // For DMs, get the other user's ID (Unique Username) to check status
                                const otherUserUserId = chat.isDM ? chat.participants.find(id => id !== userId) : null;
                                const statusData = allUserStatuses[otherUserUserId] || {};
                                
                                // Status is based on perceived online status from the map
                                const isOnline = statusData.isPerceivedOnline;
                                const statusTitle = isOnline ? 'Online' : 'Offline';
                                
                                return (
                                    <div
                                        key={chat.id}
                                        onClick={() => handleChatSelection(chat.id, chat.isDM)}
                                        className={`flex items-center p-4 cursor-pointer border-b ${theme.sidebarBorder} ${chat.id === currentChatId ? theme.activeBg : theme.hoverBg}`}
                                    >
                                        <div className="relative flex-shrink-0 mr-4">
                                            {chat.isDM ? (
                                                <InitialAvatar 
                                                    name={chat.name} 
                                                    userId={otherUserUserId} // Use other user's ID for color consistency
                                                    size="h-10 w-10 text-lg" 
                                                />
                                            ) : (
                                                <div className="p-2 rounded-full bg-green-500 text-white shadow-md">
                                                    <Users className="w-5 h-5"/>
                                                </div>
                                            )}
                                            {/* Status Dot for DMs */}
                                            {chat.isDM && (
                                                <div 
                                                    className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 ${theme.sidebarBg} ${isOnline ? 'bg-green-500' : 'bg-gray-500'}`}
                                                    title={statusTitle}
                                                ></div>
                                            )}
                                        </div>
                                        <div className="overflow-hidden flex-1">
                                            <p className="font-semibold truncate">{chat.name}</p>
                                            <p className={`text-xs ${theme.otherTimeText} truncate`}>
                                                {chat.isDM ? otherUserUserId : 'Public Group'}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        
                        {/* Fixed "Add New" Button */}
                        <div className={`sticky bottom-0 left-0 right-0 p-4 border-t border-indigo-600/30 ${theme.sidebarBg} bg-opacity-95 backdrop-blur-sm`} style={{ zIndex: 10 }}>
                             <button 
                                onClick={handleOpenAdd} 
                                className="w-full py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.01] shadow-lg flex items-center justify-center"
                            >
                                <Plus className="w-5 h-5 mr-2"/> {activeTab === 'dms' ? 'Start New DM' : 'Create New Group'}
                            </button>
                        </div>

                    </div>
                </div>

                {/* Main Chat Area */}
                <div className={`flex-1 flex flex-col ${theme.chatBg}`}>
                    
                    {/* Mobile Header and Current Chat Header */}
                    <div className={`p-4 ${theme.headerBg} flex items-center justify-between shadow-sm md:hidden border-b ${theme.sidebarBorder}`}>
                        <button 
                            onClick={() => setIsSidebarOpen(true)} 
                            className={`p-2 rounded-full ${theme.hoverBg}`}
                            title="Open Menu"
                        >
                            <Menu className="w-6 h-6"/>
                        </button>
                        <h1 className="text-lg font-bold truncate flex-1 text-center">{currentChat?.name || '6475 Chat'}</h1>
                    </div>

                    {/* Chat Header (Desktop) */}
                    {currentChatId && !showJoinButton && (
                        <div className={`p-4 ${theme.headerBg} flex items-center justify-between border-b ${theme.sidebarBorder} z-10`}>
                            <div className="flex items-center">
                                <div className={`p-3 rounded-full mr-3 ${currentChatInfo?.isDM ? 'bg-indigo-500' : 'bg-green-500'} text-white shadow-md`}>
                                    {currentChatInfo?.icon && <currentChatInfo.icon className="w-6 h-6"/>}
                                </div>
                                <div>
                                    <h3 className="text-xl font-bold truncate">{currentChatInfo?.name}</h3>
                                    <p className={`text-sm ${theme.otherTimeText} font-medium`}>
                                        {currentChatInfo?.participants?.length || 1} {currentChatInfo?.participants?.length === 1 ? 'member' : 'members'}
                                    </p>
                                </div>
                            </div>
                            
                            {/* Action Buttons */}
                            <div className="flex items-center space-x-3">
                                {/* Action Button: Add Member to Group (Only for public groups) */}
                                {currentChatInfo && !currentChatInfo.isDM && isParticipant && (
                                    <button
                                        onClick={() => setIsManageGroupModal(true)}
                                        className="p-3 rounded-full bg-indigo-600 text-white hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.05] shadow-md"
                                        title="Add member"
                                    >
                                        <UserPlus className="w-5 h-5" />
                                    </button>
                                )}
                            </div>
                        </div>
                    )}


                    {/* Chat Messages Area */}
                    <div className="flex-1 p-6 overflow-y-auto chat-scrollbar flex flex-col space-y-5">
                        
                        {/* Empty/Unselected State */}
                        {!currentChatId && (
                            <div className="flex flex-col items-center justify-center flex-1 text-center text-gray-400">
                                <MessageSquare className="w-16 h-16 mb-4 text-indigo-400"/>
                                <p className="text-xl font-semibold">Welcome to 6475 Chat!</p>
                                <p className="text-sm mt-1">Select a conversation or start a new one using the sidebar.</p>
                            </div>
                        )}

                        {/* Join Group Prompt */}
                        {showJoinButton && (
                            <div className="flex flex-col items-center justify-center flex-1 text-center p-8">
                                <Users className="w-12 h-12 text-green-400 mb-4"/>
                                <p className="text-2xl font-semibold mb-2">Join "{currentChat?.name}"</p>
                                <p className={`mb-6 text-gray-400`}>This public group has {currentChat?.participants?.length || 1} {currentChat?.participants?.length === 1 ? 'member' : 'members'}. Join to participate.</p>
                                <button
                                    onClick={handleJoinGroup}
                                    className="px-8 py-3 bg-green-600 text-white font-bold rounded-xl hover:bg-green-700 transition duration-150 transform hover:scale-[1.03] shadow-lg"
                                >
                                    <LogIn className="w-5 h-5 inline mr-2"/> Join Group
                                </button>
                                {error && <p className="text-red-400 mt-4 text-sm font-medium">{error}</p>}
                            </div>
                        )}

                        {/* Display Messages */}
                        {currentChatId && isParticipant && chatData?.messages.map((message, index) => {
                            const isMyMessage = message.senderId === userId;
                            const prevMessage = chatData.messages[index - 1];
                            const showSenderInfo = !isMyMessage && (
                                !prevMessage || prevMessage.senderId !== message.senderId || prevMessage.type === 'system'
                            );
                            
                            // Get display name, falling back to senderId (Unique Username)
                            const senderInfo = allUserStatuses[message.senderId];
                            const senderDisplayName = senderInfo?.displayName || message.senderId || 'Unknown';
                            

                            if (message.type === 'system') {
                                return (
                                    <div key={index} className="text-center text-xs text-gray-500 italic py-2">
                                        {message.text}
                                    </div>
                                );
                            }

                            return (
                                <div 
                                    key={index} 
                                    className={`flex ${isMyMessage ? 'justify-end' : 'justify-start'}`}
                                >
                                    
                                    {/* AVATAR PLACEMENT (Only for others' messages) */}
                                    {!isMyMessage && (
                                        <div className={`mr-3 ${showSenderInfo ? 'self-start mt-2' : 'self-end'}`}>
                                            {showSenderInfo ? (
                                                <InitialAvatar 
                                                    name={senderDisplayName} 
                                                    userId={message.senderId} // Use sender's ID for color
                                                    size="h-8 w-8 text-sm" 
                                                />
                                            ) : (
                                                // Placeholder to keep messages aligned when avatar is hidden
                                                <div className="w-8 h-8"></div>
                                            )}
                                        </div>
                                    )}

                                    <div className={`max-w-[80%] sm:max-w-[70%] md:max-w-[60%] lg:max-w-[50%]`}>
                                        
                                        {/* Sender Info (Only for others' messages and when it's the first in a sequence) */}
                                        {showSenderInfo && (
                                            <p className={`text-xs mb-1 ${theme.otherSenderText} font-bold`}>
                                                {senderDisplayName}
                                            </p>
                                        )}

                                        {/* Message Bubble (Increased padding and rounded-2xl for a softer look) */}
                                        <div className={`px-5 py-3 rounded-2xl shadow-sm transition-colors duration-300 ${isMyMessage ? `${theme.userBubbleBg} text-white rounded-br-md` : `${theme.otherBubbleBg} ${theme.otherBubbleText} rounded-tl-md`}`}>
                                            <LinkRenderer text={message.text} theme={theme} />
                                            <p className={`text-[10px] text-right mt-1 font-medium ${isMyMessage ? 'text-indigo-200' : theme.otherTimeText}`}>
                                                {formatTime(message.timestamp)}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                        <div ref={messagesEndRef} />
                    </div>

                    {/* Message Input Area */}
                    {currentChatId && isParticipant && (
                        <div className={`p-4 border-t ${theme.sidebarBorder} ${theme.headerBg} flex flex-col`}>
                            {error && <p className="text-sm text-red-400 mb-2 font-medium">{error}</p>}
                            
                            {/* Typing Indicator UI */}
                            {typingUsers.length > 0 && (
                                <div className={`text-sm mb-2 px-1 flex items-center ${theme.otherTimeText}`}>
                                    <span className="font-semibold text-green-400 mr-2">{getTypingMessage()}</span>
                                    <div className="flex space-x-1">
                                        <div className={`w-2 h-2 rounded-full bg-green-500 animate-[pulse_1.5s_infinite_100ms]`}></div>
                                        <div className={`w-2 h-2 rounded-full bg-green-500 animate-[pulse_1.5s_infinite_200ms]`}></div>
                                        <div class={`w-2 h-2 rounded-full bg-green-500 animate-[pulse_1.5s_infinite_300ms]`}></div>
                                    </div>
                                </div>
                            )}

                            <form onSubmit={handleSendMessage} className="flex space-x-3">
                                <input
                                    type="text"
                                    value={messageInput}
                                    onChange={handleTyping}
                                    placeholder="Send a message..."
                                    disabled={!isParticipant}
                                    className={`flex-1 p-4 rounded-xl ${theme.inputBg} ${theme.text} border ${theme.inputBorder} focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 transition-colors`}
                                />
                                <button
                                    type="submit"
                                    disabled={messageInput.trim() === '' || !isParticipant}
                                    className="p-4 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition duration-150 transform hover:scale-[1.05] disabled:bg-gray-500 disabled:transform-none shadow-md"
                                    title="Send Message"
                                >
                                    <Send className="w-6 h-6"/>
                                </button>
                            </form>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default App;
